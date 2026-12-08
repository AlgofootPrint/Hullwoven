// Captures clean-state screenshots of every key UI state from an isolated server + database.
// Usage: node scripts/capture.mjs [outDir]   (outputs are ignored test artifacts)
import {spawn} from 'node:child_process';
import {mkdir} from 'node:fs/promises';
import {existsSync,readdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
const cache=resolve('node_modules/.cache/hullwoven-playwright');
if(existsSync(cache)&&readdirSync(cache).some(n=>n.startsWith('chromium-')))process.env.PLAYWRIGHT_BROWSERS_PATH=cache;
const {chromium}=await import('@playwright/test');
const out=resolve(process.argv[2]||'test-results/evidence/screenshots');await mkdir(out,{recursive:true});
const port=4331,base=`http://127.0.0.1:${port}`;
const server=spawn(process.execPath,['server/index.mjs'],{env:{...process.env,PORT:String(port),HW_TEST_DB:`capture-${Date.now()}.sqlite`,...(process.env.HW_CAPTURE_LIVE==='1'?{HW_SOLANA_IDENTITY:'solana-desk.json'}:{})},stdio:'ignore'});
try{
 for(let i=0;;i++){try{if((await fetch(base+'/api/health')).ok)break;}catch{}if(i>80)throw new Error('server did not start');await delay(100);}
 const browser=await chromium.launch();
 const shoot=async(page,name,full=true)=>{if(full)await page.addStyleTag({content:'.topbar{position:static!important}'});await page.evaluate(()=>document.fonts.ready);await delay(1100);await page.screenshot({path:`${out}/${name}.png`,fullPage:full});console.log('saved',name);};
 for(const [label,viewport] of [['desktop',{width:1440,height:960}],['mobile',{width:390,height:844}]]){
  for(const locale of ['en','ko']){
   const ctx=await browser.newContext({viewport,locale:locale==='ko'?'ko-KR':'en-US',deviceScaleFactor:1});
   const page=await ctx.newPage();await page.goto(base);
   await shoot(page,`${label}-${locale}-1-initial`);
   const verifyName=locale==='ko'?'작업 패킷 검증':'Verify the work packet';
   await page.getByRole('radio').nth(3).check();await page.getByRole('button',{name:verifyName}).click();await page.locator('.decision-block').waitFor();await page.evaluate(()=>document.querySelector(innerWidth<800?'.decision':'#desk').scrollIntoView({block:'start'}));await shoot(page,`${label}-${locale}-2-blocked`,false);
   await page.getByRole('radio').nth(0).check();
   await page.getByRole('button',{name:verifyName}).click();await page.locator('.split').waitFor();await page.locator('#desk').scrollIntoViewIfNeeded();
   await shoot(page,`${label}-${locale}-3-verified`,label==='mobile');
   await page.getByRole('button',{name:locale==='ko'?'양도 시뮬레이션 기록':'Record assignment rehearsal'}).click();await page.locator('.receipt').waitFor();
   await shoot(page,`${label}-${locale}-4-receipt`,false);
   await shoot(page,`${label}-${locale}-5-full`);
   if(process.env.HW_CAPTURE_LIVE==='1'&&((label==='desktop'&&locale==='en')||(label==='mobile'&&locale==='ko'))){
    await page.getByRole('button',{name:locale==='ko'?/솔라나/:/Register on Solana/}).click();await page.locator('.registry-facts').waitFor({timeout:90000});
    await page.evaluate(()=>document.querySelector('.registry').scrollIntoView({block:'center'}));await shoot(page,`${label}-${locale}-6-registered`,false);
    await page.getByRole('button',{name:locale==='ko'?'하자 인정: 청구 토큰 동결':'Uphold defect: freeze claim token'}).click();await page.locator('.registry-frozen').waitFor({timeout:90000});
    await page.evaluate(()=>document.querySelector('.registry').scrollIntoView({block:'center'}));await shoot(page,`${label}-${locale}-7-frozen`,false);
    await page.getByRole('button',{name:locale==='ko'?'하자 기각: 청구 토큰 동결 해제':'Reject defect: thaw claim token'}).click();await page.getByRole('button',{name:locale==='ko'?'보증 종료: 청구 토큰 상환':'Warranty ended: redeem claim token'}).waitFor({timeout:90000});
    await page.getByRole('button',{name:locale==='ko'?'보증 종료: 청구 토큰 상환':'Warranty ended: redeem claim token'}).click();await page.locator('.registry-released').waitFor({timeout:90000});
    await page.evaluate(()=>document.querySelector('.registry').scrollIntoView({block:'center'}));await shoot(page,`${label}-${locale}-8-released`,false);
   }
   await ctx.close();
   await fetch(base+'/api/claim-desk').then(r=>r.json()).then(d=>fetch(base+'/api/test/reset',{method:'POST',headers:{'content-type':'application/json','x-hw-session':d.token},body:'{}'}));
  }
 }
 await browser.close();
}finally{server.kill();}
