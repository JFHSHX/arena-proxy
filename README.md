# arena-proxy

零依赖 Node 反向代理，默认目标 [arena.ai](https://arena.ai)（LMArena 更名后的 AI 竞技场，Arena Intelligence Inc.）。
纯 Node 标准库实现，风格同 kook-memory-bridge。

## 用法

```bash
node arena-proxy.mjs                          # 默认 127.0.0.1:8790 → https://arena.ai
node arena-proxy.mjs --port 9000              # 换端口
node arena-proxy.mjs --host 0.0.0.0           # 允许局域网访问（注意安全）
node arena-proxy.mjs --target https://其他站   # 通用反代，可代理任意 http/https 站点
node arena-proxy.mjs --quiet                  # 关闭访问日志
```

浏览器打开 `http://127.0.0.1:8790/chat` 即可使用（proot 与 Android 共享网络时，手机浏览器直接访问同一地址）。

## arena.ai 反代可行性分析（2026-12-19 实测）

**站点结构**：Next.js（App Router）→ Vercel 源站 → Cloudflare CDN。

**Cloudflare 质询是按路径划分的，不是全局**（Node fetch 实测，无浏览器指纹）：

| 路径 | 结果 |
|---|---|
| `/`、`/leaderboard*`、`/nextjs-api/model-catalog` | 403 托管质询（间歇性，有时直接 200） |
| `/chat` `/text` `/image` `/direct` `/side-by-side` `/search` `/code` `/agent` `/max` `/faq` `/blog` 等应用路由 | 200 直接通过 |
| `/_next/static/*`、robots.txt、sitemap.xml | 200 直接通过 |
| `/nextjs-api/bootstrap-user` | 200 JSON |
| `/nextjs-api/stream/create-evaluation`（聊天提交） | 401 JSON（到达源站，未被质询） |
| `/api/me` | 401 JSON |

**聊天链路**：提交走 `POST /nextjs-api/stream/create-evaluation`（新会话）或
`/nextjs-api/stream/post-to-evaluation/{id}`（续聊），SSE 流式返回；
请求体含页面 JS 生成的 reCAPTCHA v3 token，且需要用户会话（匿名只拿到
`userState: provisional`）。→ **脚本直调聊天接口不可行，浏览器经反代完全可行**。

**结论：可以反代。** 应用页面、静态资源、多数 API 无质询直接透传；
被质询的路径真实浏览器经代理访问时也能自动完成质询（本代理的 Set-Cookie
重写保证了 cf_clearance 等 cookie 能在代理域名下存活）。

## 实现要点

- 保留目标站 Host / SNI（Cloudflare 按 Host 路由），HTTP/1.1 上游 + keep-alive 连接池
- 全流式转发（pipe，不缓冲）：SSE 流式输出、大文件下载均正常
- WebSocket upgrade 透传（已测 101 握手 + accept key 正确）
- **Set-Cookie 重写**：去掉 `Domain` / `Secure` / `Partitioned` / `SameSite=None`，
  否则 `Domain=arena.ai` 的 cookie 在代理域名下会被浏览器拒收，导致会话/质询状态丢失；
  从 rawHeaders 逐枚解析（部分 Node 构建无 getSetCookie）
- **Location 重写**：指向目标站的绝对地址还原为代理 origin；跨域地址（help.arena.ai）原样放行
- 上游错误返回 502 JSON；请求中止即断开上游

## 测试结果（2026-12-19）

- 经代理 `/chat` 200（205KB 完整 HTML，含全部 \_next 脚本引用）
- 静态 CSS/JS 200；bootstrap-user 200 JSON；create-evaluation 401 JSON（未被质询）
- 本地源站回归：Set-Cookie 重写 PASS、Location 重写 PASS、WebSocket 101 PASS

## 已知限制

1. CF 质询路径（`/`、`/leaderboard*`）对纯脚本客户端仍是 403 —— 这是 Cloudflare
   侧行为，任何反代都无法替脚本完成 JS 质询；浏览器场景不受影响。
2. 聊天 API 需要会话 + reCAPTCHA，仅限浏览器场景使用。
3. 不做 HTML body 内的绝对 URL 重写（站点本身使用相对路径，无需重写；
   如需代理强依赖绝对 URL 的站点需另行处理）。
4. 遵守目标站服务条款：反代仅供个人访问使用，勿用于批量抓取或转售。
