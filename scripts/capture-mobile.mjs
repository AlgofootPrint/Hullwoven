// Viewport-sized mobile captures (not full page) for close inspection.
import {spawn} from 'node:child_process';import {mkdir} from 'node:fs/promises';import {resolve} from 'node:path';import {existsSync,readdirSync} from 'node:fs';import {setTimeout as delay} from 'node:timers/promises';
const cache=resolve('node_modules/.cache/hullwoven-playwright');if(existsSync(cache)&&readdirSync(cache).some(n=>n.startsWith('chromium-')))process.env.PLAYWRIGHT_BROWSERS_PATH=cache;
const {chromium}=await import('@playwright/test');const out=resolve('test-results/evidence/mobile');await mkdir(out,{recursive:true});
const port=4332,base=`http://127.0.0.1:${port}`;const server=spawn(process.execPath,['server/index.mjs'],{env:{...process.env,PORT:String(port),HW_TEST_DB:`mobile-${Date.now()}.sqlite`},stdio:'ignore'});
try{for(let i=0;;i++){try{if((await fetch(base+'/api/health')).ok)break;}catch{}if(i>80)throw new Error('no server');await delay(100);}
 const b=await chromium.launch();const ctx=await b.newContext({viewport:{width:Number(process.argv[2]||390),height:844},locale:'ko-KR',deviceScaleFactor:2});const page=await ctx.newPage();await page.goto(base);await page.evaluate(()=>document.fonts.ready);await delay(1200);
 let i=0;for(const sel of ['.hero','.how','#desk','.packet','.decision']){await page.locator(sel).first().scrollIntoViewIfNeeded();await page.evaluate(s=>document.querySelector(s).scrollIntoView({block:'start'}),sel);await delay(500);await page.screenshot({path:`${out}/${++i}-${sel.replace(/\W/g,'')}.png`});}
 await page.getByRole('button',{name:'작업 패킷 검증'}).click();await page.locator('.split').waitFor();await delay(1000);await page.evaluate(()=>document.querySelector('.split').scrollIntoView({block:'start'}));await delay(400);await page.screenshot({path:`${out}/6-split.png`});
 await page.getByRole('button',{name:'양도 시뮬레이션 기록'}).click();await page.locator('.receipt').waitFor();await delay(1200);await page.screenshot({path:`${out}/7-receipt.png`});
 console.log('overflow',await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth));await b.close();}finally{server.kill();}
