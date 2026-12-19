const pw = '/root/workspace/nvidia-playground-cf/node_modules/playwright-core';
const { chromium } = require(pw);
const fs = require('fs');
const EXE = '/root/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux-arm64/chrome-headless-shell';
const COOKIE_FILE = '/storage/emulated/0/ans/arena.ai.txt';
const PROXY = 'http://127.0.0.1:8790';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Safari/537.36';
const mask = s => String(s).replace(/[A-Za-z0-9_.=-]{45,}/g,'<REDACTED>').replace(/[\w.+-]+@[\w.-]+/g,'<EMAIL>');
const raw = fs.readFileSync(COOKIE_FILE,'utf8').trim();
const pairs=(raw.match(/[A-Za-z0-9_.-]+=[^;\n]+/g)||[]).map(s=>s.trim()).filter(s=>s.includes('='));
const cookies=pairs.map(p=>{const i=p.indexOf('=');return{name:p.slice(0,i),value:p.slice(i+1),domain:'127.0.0.1',path:'/',httpOnly:false,secure:false,expires:-1};});

(async () => {
  const browser = await chromium.launch({ executablePath: EXE, args: ['--no-sandbox','--disable-dev-shm-usage'] });
  const ctx = await browser.newContext({ viewport:{width:900,height:750}, userAgent: UA, ignoreHTTPSErrors:true });
  await ctx.addCookies(cookies);
  const page = await ctx.newPage();
  await page.addInitScript(()=>{try{Object.defineProperty(navigator,'webdriver',{get:()=>undefined});}catch(e){}});
  const apiHits=[];
  page.on('response', r=>{const u=r.url();if(/create-evaluation|post-to-evaluation|\/stream\/|\/api\/|invoke|generate/i.test(u)&&!/\.(js|css|png|svg|woff)/.test(u))apiHits.push(r.status()+' '+u.replace(PROXY,'').slice(0,90));});
  try {
    await page.goto(PROXY+'/chat',{waitUntil:'domcontentloaded',timeout:45000});
    await page.waitForTimeout(12000);
    // 全面探测输入元素
    const probe = await page.evaluate(()=>{
      const out=[];
      for(const e of document.querySelectorAll('*')){
        const tag=e.tagName, ce=e.getAttribute('contenteditable'), role=e.getAttribute('role');
        const ph=e.getAttribute('placeholder')||e.getAttribute('data-placeholder')||e.getAttribute('aria-label')||'';
        if(tag==='TEXTAREA'||tag==='INPUT'||ce!=null||role==='textbox'||/what would you like/i.test(ph)){
          const r=e.getBoundingClientRect();
          out.push({tag,ce,ph:ph.slice(0,40),role,type:e.type||'',w:Math.round(r.width),h:Math.round(r.height),vis:e.getClientRects().length>0,cls:String(e.className||'').slice(0,45)});
        }
      }
      return out.slice(0,20);
    });
    console.log('=== 输入元素候选 ===');
    for(const c of probe) console.log(' ', JSON.stringify(c));
    // 尝试定位可输入元素并发送
    const target = await page.evaluateHandle(()=>{
      const vis=e=>e.getClientRects().length>0;
      const cands=[...document.querySelectorAll('textarea,input,[contenteditable],\n        [contenteditable="plaintext-only"],[role="textbox"]')].filter(vis);
      // 优先 contenteditable / textarea
      return cands.find(e=>e.getAttribute('contenteditable')!=null||e.tagName==='TEXTAREA')||cands[0]||null;
    });
    const el=target.asElement();
    if(el){
      console.log('>>> 找到输入元素，尝试发送测试消息...');
      await el.click({timeout:5000}).catch(e=>console.log('click err:',e.message.slice(0,60)));
      await page.waitForTimeout(500);
      await page.keyboard.type('Reply with exactly one word: pong',{delay:25});
      await page.waitForTimeout(800);
      await page.screenshot({path:'/root/workspace/arena-typed.png'});
      // 尝试 Enter 发送
      await page.keyboard.press('Enter');
      console.log('>>> 已按 Enter，等待 30s 响应...');
      await page.waitForTimeout(30000);
      const after = await page.evaluate(()=>({
        url: location.href,
        bodyTail: document.body.innerText.slice(-600),
        hasPong: /pong/i.test(document.body.innerText)
      }));
      console.log('发送后 url:', after.url);
      console.log('含 pong:', after.hasPong?'YES✓':'NO');
      console.log('body尾(掩码):', mask(after.bodyTail));
      await page.screenshot({path:'/root/workspace/arena-after-send.png'});
    } else {
      console.log('>>> 仍未找到可输入元素');
    }
    console.log('=== API 调用 ===');
    for(const h of apiHits.slice(0,15)) console.log(' ', h);
  } catch(e){ console.log('ERROR:', e.message); }
  finally { await browser.close(); }
  console.log('DONE');
})().catch(e=>{console.log('FATAL',e.message);process.exit(1);});
