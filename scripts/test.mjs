import {spawnSync} from 'node:child_process';
import {resolve} from 'node:path';
import {existsSync,readdirSync} from 'node:fs';
const ui=process.argv.includes('--ui');
const demo=process.argv.includes('--demo');
const media=process.argv.includes('--media');
const mediaCache=resolve('node_modules/.cache/hullwoven-playwright');
if(demo&&(!existsSync(mediaCache)||!readdirSync(mediaCache).some(name=>name.startsWith('chromium-')))){const setup=spawnSync(process.execPath,['node_modules/playwright/cli.js','install','chromium','ffmpeg'],{stdio:'inherit',env:{...process.env,PLAYWRIGHT_BROWSERS_PATH:mediaCache}});if(setup.status!==0)process.exit(setup.status??1);}
const args=ui||demo||media?['node_modules/@playwright/test/cli.js','test']:process.argv.includes('--rpc')?['scripts/rpc-smoke.mjs']:process.argv.includes('--devnet')?['scripts/devnet-witness.mjs']:process.argv.includes('--registry')?['scripts/devnet-registry.mjs']:process.argv.includes('--privacy')?['scripts/privacy-check.mjs']:process.argv.includes('--local')?['scripts/local-smoke.mjs']:['--test','tests/*.test.mjs'];
const useProjectBrowser=existsSync(mediaCache)&&readdirSync(mediaCache).some(name=>name.startsWith('chromium-'));
const result=spawnSync(process.execPath,args,{stdio:'inherit',env:{...process.env,...(useProjectBrowser?{PLAYWRIGHT_BROWSERS_PATH:mediaCache}:{}),HW_RECORD_DEMO:demo?'1':'0',HW_REVIEW_MEDIA:media?'1':'0'}});
if(result.error)console.error(result.error.message);
process.exitCode=result.status??1;
import('./clean-data.mjs').then(m=>m.cleanData()).catch(()=>{});
