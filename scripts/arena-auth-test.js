const pw = '/root/workspace/nvidia-playground-cf/node_modules/playwright-core';
const { chromium } = require(pw);
const fs = require('fs');
const EXE = '/root/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux-arm64/chrome-headless-shell';
const COOKIE_FILE = '/storage/emulated/0/ans/arena.ai.txt';
const PROXY = 'http://127.0.0.1:8790';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Safari/537.36';
const mask = s => String(s).replace(/[A-Za-z0-9_.=-]{40,}/g,'<REDACTED>').replace(/[\w.+-]+@[\w.-]+/g,'<EMAIL>');

// 解析 cookie 头 → Playwright cookie 对象（注入为 127.0.0.1，代理会转发给 arena.ai）
const raw = fs.readFileSync(COOKIE_FILE, 'utf8').trim();
const pairs = (raw.match(/[A-Za-z0-9_.-]+=[^;\n]+/g) || []).map(s=>s.trim()).filter(s=>s.includes('='));
const cookies = pairs.map(p => { const i = p.indexOf('='); return { name: p.slice(0,i), value: p.slice(i+1), domain: '127.0.0.1', path: '/', httpOnly: false, secure: false, expires: -1 }; });
console.log('注入 cookie 数:', cookies.length, '| 含 auth:', cookies.some(c=>c.name.startsWith('arena-auth')) ? 'YES':'NO');

(async () => {
  // 代理存活检查
  try { const h = await fetch(PROXY + '/chat', { method:'HEAD' }); console.log('代理 8790:', h.status); } catch(e){ console.log('代理不可达:', e.message); }
  const browser = await chromium.launch({ executablePath: EXE, args: ['--no-sandbox','--disable-dev-shm-usage'] });
  const ctx = await browser.newContext({ viewport:{width:900,height:700}, userAgent: UA, ignoreHTTPSErrors: true });
  await ctx.addCookies(cookies);
  const page = await ctx.newPage();
  await page.addInitScript(() => { try{ Object.defineProperty(navigator,'webdriver',{get:()=>undefined}); }catch(e){} });
  try {
    await page.goto(PROXY + '/chat', { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(9000);
    console.log('title:', await page.title());
    console.log('url:', page.url());
    const state = await page.evaluate(() => {
      const vis = e => e.getClientRects().length > 0;
      const txt = document.body.innerText;
      const hasLogin = /\bLog in\b|\bSign up for free\b/.test(txt);
      const inputs = [...document.querySelectorAll('textarea,input,[contenteditable="true"],[role="textbox"]')].filter(vis).map(e=>({tag:e.tagName, ce:e.getAttribute('contenteditable'), ph:e.placeholder||e.getAttribute('data-placeholder')||e.getAttribute('aria-label')||''}));
      const btns = [...document.querySelectorAll('button')].filter(vis).map(b=>(b.innerText||b.getAttribute('aria-label')||'').trim().slice(0,20)).filter(Boolean).slice(0,15);
      return { hasLoginWall: hasLogin, inputs, btns, bodyStart: txt.slice(0,180) };
    });
    console.log('登录墙还在吗:', state.hasLoginWall ? 'YES(未登录)' : 'NO(已登录✓)');
    console.log('输入框:', JSON.stringify(state.inputs));
    console.log('按钮:', JSON.stringify(state.btns));
    console.log('body(掩码):', mask(state.bodyStart));
    await page.screenshot({ path: '/root/workspace/arena-auth-chat.png' });
    console.log('截图: /root/workspace/arena-auth-chat.png');
  } catch(e) { console.log('ERROR:', e.message); }
  finally { await browser.close(); }
  console.log('DONE');
})().catch(e=>{console.log('FATAL',e.message);process.exit(1);});
