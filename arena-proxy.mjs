#!/usr/bin/env node
// arena-proxy — 零依赖反向代理（默认目标 arena.ai / LMArena）
//
// 用法:
//   node arena-proxy.mjs [--port 8790] [--host 127.0.0.1] [--target https://arena.ai] [--quiet]
//
// 特性:
//   - 纯 Node 标准库，无第三方依赖
//   - 保留目标站 Host / SNI，HTTP/1.1 上游，keep-alive 连接池
//   - 全流式转发（SSE / 大文件 / 下载不缓冲）
//   - WebSocket upgrade 透传
//   - Set-Cookie 重写：去掉 Domain / Secure / Partitioned / SameSite=None，
//     使 Cloudflare 的 __cf_bm / cf_clearance 及会话 cookie 能在代理域名下生效
//   - Location 重写：指向目标站的绝对地址改写到代理 origin
//
// 已知边界（Cloudflare 侧，非代理能解决）:
//   - 目标站对 / 、/leaderboard* 、/nextjs-api/model-catalog 下发托管质询；
//     真实浏览器经代理访问时可自动完成质询（cookie 重写后可保持），
//     纯脚本客户端这些路径会拿到 403 质询页。
//   - 聊天接口需要用户会话 + 页面生成的 reCAPTCHA token，仅限浏览器场景。

import http from 'node:http';
import https from 'node:https';
import { URL } from 'node:url';

// ---------- 参数 ----------
const argv = process.argv.slice(2);
const argVal = (name, dflt) => {
  const i = argv.indexOf('--' + name);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : dflt;
};
const LISTEN_HOST = argVal('host', '127.0.0.1');
const LISTEN_PORT = Number(argVal('port', '8790'));
const TARGET = new URL(argVal('target', 'https://arena.ai'));
const QUIET = argv.includes('--quiet');
if (!Number.isInteger(LISTEN_PORT) || LISTEN_PORT <= 0 || LISTEN_PORT > 65535) {
  console.error('无效端口: ' + argVal('port', '8790'));
  process.exit(1);
}

const TARGET_ORIGIN = TARGET.origin;                    // https://arena.ai
const IS_HTTPS = TARGET.protocol === 'https:';
const upstreamMod = IS_HTTPS ? https : http;
const UP_PORT = TARGET.port ? Number(TARGET.port) : (IS_HTTPS ? 443 : 80);
const HOP_REQ = new Set(['connection', 'proxy-connection', 'keep-alive',
  'proxy-authenticate', 'proxy-authorization', 'te', 'trailer',
  'transfer-encoding', 'upgrade', 'host']);
const HOP_RES = new Set(['connection', 'proxy-connection', 'keep-alive',
  'transfer-encoding', 'te', 'trailer', 'upgrade']);

const agent = new (IS_HTTPS ? https.Agent : http.Agent)({ keepAlive: true, maxSockets: 32, scheduling: 'lifo' });

const t8 = () => new Date().toTimeString().slice(0, 8);
const log = (...a) => { if (!QUIET) console.log(t8(), ...a); };

// ---------- 重写规则 ----------
// Set-Cookie: 去掉 Domain（域名不匹配会被浏览器拒收）、Secure（本地 http 下发不了）、
// Partitioned、SameSite=None（无 Secure 时浏览器会拒绝）。其余属性原样保留。
function fixSetCookie(c) {
  return c.split(';')
    .filter((part) => {
      const p = part.trim().toLowerCase();
      if (p.startsWith('domain=')) return false;
      if (p === 'secure' || p === 'partitioned') return false;
      if (p.startsWith('samesite=none')) return false;
      return true;
    })
    .join('; ')
    .trim();
}

// Location: 指向目标站的绝对地址 → 代理 origin（按客户端实际使用的 host 还原）
function fixLocation(loc, req) {
  if (!loc || typeof loc !== 'string') return loc;
  if (loc.startsWith(TARGET_ORIGIN)) {
    const host = req.headers['x-forwarded-host'] || req.headers.host || (LISTEN_HOST + ':' + LISTEN_PORT);
    return 'http://' + host + loc.slice(TARGET_ORIGIN.length);
  }
  return loc; // 跨域 Location（如 help.arena.ai）原样放行
}

// ---------- 请求头 ----------
function upstreamHeaders(req) {
  const headers = {};
  for (const [k, v] of Object.entries(req.headers)) {
    if (HOP_REQ.has(k.toLowerCase())) continue;
    headers[k] = v;
  }
  headers.host = TARGET.host; // 关键：保留目标站 Host（Cloudflare 按它路由）
  const ip = req.socket.remoteAddress || '';
  headers['x-forwarded-for'] = req.headers['x-forwarded-for']
    ? req.headers['x-forwarded-for'] + ', ' + ip : ip;
  headers['x-forwarded-proto'] = 'https';
  return headers;
}

// ---------- 主服务 ----------
const server = http.createServer((req, res) => {
  const t0 = Date.now();
  let bytes = 0;

  const ureq = upstreamMod.request({
    hostname: TARGET.hostname,
    port: UP_PORT,
    path: req.url,
    method: req.method,
    headers: upstreamHeaders(req),
    agent,
    ...(IS_HTTPS ? { servername: TARGET.hostname } : {}), // SNI
  }, (ures) => {
    const outHeaders = {};
    for (const [k, v] of Object.entries(ures.headers)) {
      const lk = k.toLowerCase();
      if (HOP_RES.has(lk)) continue;
      if (lk === 'set-cookie') continue; // 单独处理（可能多枚）
      if (lk === 'location') { outHeaders[k] = fixLocation(String(v), req); continue; }
      outHeaders[k] = v;
    }
    // 多枚 Set-Cookie：从 rawHeaders 逐枚解析（部分 Node 构建无 getSetCookie，res.headers 会把多枚合并成字符串）
    const rawCookies = [];
    for (let i = 0; i < ures.rawHeaders.length; i += 2) {
      if (ures.rawHeaders[i].toLowerCase() === 'set-cookie') rawCookies.push(ures.rawHeaders[i + 1]);
    }
    if (rawCookies.length) outHeaders['set-cookie'] = rawCookies.map(fixSetCookie);
    res.writeHead(ures.statusCode, outHeaders);
    ures.on('data', (c) => { bytes += c.length; });
    ures.pipe(res); // 全流式：SSE / 流式下载不缓冲
    const done = () => log(req.method, req.url, ures.statusCode, (Date.now() - t0) + 'ms', bytes + 'B');
    ures.on('end', done);
    ures.on('error', done);
    res.on('close', () => { if (!res.writableEnded) ureq.destroy(); });
  });

  ureq.on('error', (e) => {
    log('ERROR', req.method, req.url, e.message);
    if (!res.headersSent) {
      res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' });
    }
    res.end(JSON.stringify({ error: 'proxy_upstream_error', message: e.message }));
  });
  req.on('error', () => ureq.destroy());
  req.pipe(ureq);
});

// ---------- WebSocket 透传 ----------
server.on('upgrade', (req, socket, head) => {
  const headers = {};
  for (const [k, v] of Object.entries(req.headers)) {
    const lk = k.toLowerCase();
    if (HOP_REQ.has(lk) && lk !== 'upgrade' && lk !== 'connection') continue;
    headers[k] = v;
  }
  headers.host = TARGET.host;
  const ureq = upstreamMod.request({
    hostname: TARGET.hostname,
    port: UP_PORT,
    path: req.url,
    method: req.method,
    headers,
    ...(IS_HTTPS ? { servername: TARGET.hostname } : {}),
  });
  ureq.on('upgrade', (ures, usocket) => {
    const lines = ['HTTP/1.1 101 Switching Protocols'];
    for (const [k, v] of Object.entries(ures.headers)) lines.push(k + ': ' + v);
    socket.write(lines.join('\r\n') + '\r\n\r\n');
    if (head && head.length) usocket.write(head);
    usocket.pipe(socket);
    socket.pipe(usocket);
    socket.on('error', () => usocket.destroy());
    usocket.on('error', () => socket.destroy());
    log('WS', req.method, req.url);
  });
  ureq.on('error', (e) => { log('WS-ERROR', req.url, e.message); socket.destroy(); });
  ureq.end();
});

// ---------- 启动 / 退出 ----------
server.on('error', (e) => { console.error('服务错误: ' + e.message); process.exit(1); });
server.listen(LISTEN_PORT, LISTEN_HOST, () => {
  log('arena-proxy 启动: http://' + LISTEN_HOST + ':' + LISTEN_PORT + '  →  ' + TARGET_ORIGIN);
  log('提示: 浏览器打开 http://' + LISTEN_HOST + ':' + LISTEN_PORT + '/chat 即可使用');
});
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => { log('收到 ' + sig + '，退出'); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 1500); });
}
