const pw = '/root/workspace/nvidia-playground-cf/node_modules/playwright-core';
const { chromium } = require(pw);
const EXE = '/root/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux-arm64/chrome-headless-shell';
const log = (...a) => console.log(...a);
const q = `(function(){
  const vis = e => e.getClientRects().length > 0;
  const sels = ['textarea','input','[contenteditable]','[contenteditable="true"]','[contenteditable=""]','[role="textbox"]'];
  const out = [];
  for (const s of sels) for (const e of document.querySelectorAll(s)) if (vis(e)) out.push({ sel: s, tag: e.tagName, ph: e.placeholder || e.getAttribute('data-placeholder') || e.getAttribute('aria-label') || '' });
  return out;
})()`;

(async () => {
  const browser = await chromium.launch({ executablePath: EXE, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const ctx = await browser.newContext({ viewport: { width: 900, height: 700 } });
  const page = await ctx.newPage();
  const apiHits = [];
  page.on('response', r => { const u = r.url(); if (/api|invoke|generate|chat|conversation|message/i.test(u) && !/\.(js|css|png|svg|woff|ico)/.test(u)) apiHits.push(r.status() + ' ' + u.slice(0, 100)); });
  try {
    await page.goto('http://127.0.0.1:8790/chat', { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(9000);
    log('初始输入类元素:', JSON.stringify(await page.evaluate(q)));
    // 点击第一个建议卡片，看是否唤起聊天输入框
    const card = page.locator('button', { hasText: 'Create a landing page' }).first();
    if (await card.count()) {
      log('>>> 点击建议卡片...');
      await card.click({ timeout: 5000 }).catch(e => log('click err:', e.message.slice(0, 80)));
      await page.waitForTimeout(6000);
      log('点击后 url:', page.url());
      log('点击后输入类元素:', JSON.stringify(await page.evaluate(q)));
      const body = await page.evaluate(() => document.body.innerText.slice(0, 400));
      log('点击后 body:', JSON.stringify(body));
    } else {
      log('>>> 未找到建议卡片');
    }
    await page.screenshot({ path: '/root/workspace/arena-chat-3-after-click.png' });
    log('API 命中:', JSON.stringify(apiHits.slice(0, 10)));
  } catch (e) {
    log('ERROR:', e.message);
  } finally {
    await browser.close();
  }
  log('DONE');
})().catch(e => { console.log('FATAL', e.message); process.exit(1); });
