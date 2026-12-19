const pw = '/root/workspace/nvidia-playground-cf/node_modules/playwright-core';
const { chromium } = require(pw);
console.log('playwright-core', require(pw + '/package.json').version);
const EXE = '/root/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux-arm64/chrome-headless-shell';
const log = (...a) => console.log(...a);

(async () => {
  const browser = await chromium.launch({ executablePath: EXE, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const ctx = await browser.newContext({ viewport: { width: 900, height: 700 } });
  const page = await ctx.newPage();
  page.on('requestfailed', r => log('REQFAIL:', r.url().slice(0, 110), (r.failure() || {}).errorText));
  page.on('response', r => { const u = r.url(); if (/api|chat|invoke|generate|conversation/i.test(u) && !/\.(js|css|png|svg|woff)/.test(u)) log('RESP:', r.status(), u.slice(0, 110)); });
  try {
    log('goto /chat ...');
    await page.goto('http://127.0.0.1:8790/chat', { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(10000);
    log('title:', await page.title());
    log('url:', page.url());
    const info = await page.evaluate(() => {
      const vis = e => e.getClientRects().length > 0;
      const fields = [...document.querySelectorAll('textarea, input, [contenteditable="true"]')].filter(vis)
        .map(e => ({ tag: e.tagName, type: e.type || '', ph: e.placeholder || e.getAttribute('data-placeholder') || e.getAttribute('aria-label') || '' }));
      const btns = [...document.querySelectorAll('button')].filter(vis)
        .map(b => (b.innerText || b.getAttribute('aria-label') || '').trim().slice(0, 25)).filter(Boolean).slice(0, 20);
      return { fields, btns, body: document.body.innerText.slice(0, 250) };
    });
    log('fields:', JSON.stringify(info.fields));
    log('buttons:', JSON.stringify(info.btns));
    log('body:', JSON.stringify(info.body));
    await page.screenshot({ path: '/root/workspace/arena-chat-1-load.png' });
    const el = (await page.evaluateHandle(() => {
      const vis = e => e.getClientRects().length > 0;
      return [...document.querySelectorAll('textarea, input, [contenteditable="true"]')].filter(vis)[0] || null;
    })).asElement();
    if (el) {
      log('>>> typing test message...');
      await el.click();
      await page.keyboard.type('hello, who are you?', { delay: 30 });
      await page.keyboard.press('Enter');
      log('>>> sent, waiting 25s...');
      await page.waitForTimeout(25000);
      const after = await page.evaluate(() => ({
        title: document.title,
        challenge: document.body.innerText.includes('Just a moment'),
        tail: document.body.innerText.slice(-500),
      }));
      log('after title:', after.title, '| challenge:', after.challenge);
      log('tail:', JSON.stringify(after.tail));
      await page.screenshot({ path: '/root/workspace/arena-chat-2-sent.png' });
    } else {
      log('>>> no visible input field');
    }
  } catch (e) {
    log('ERROR:', e.message);
    try { await page.screenshot({ path: '/root/workspace/arena-chat-err.png' }); } catch (e2) {}
  } finally {
    await browser.close();
  }
  log('DONE');
})().catch(e => { console.log('FATAL', e.message); process.exit(1); });
