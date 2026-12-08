// Removes throwaway ledgers and keys that isolated test/capture servers leave in data/.
// Only files named for a test run are touched; the preview database, demo signer keys and desk key are never removed.
import {readdirSync,rmSync,statSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
export const TEST_FILE=/^(claims|keys|solana)-(api|browser|capture|mobile|judge\d*|fixcheck|auditcheck|cosig)[-.][-a-zA-Z0-9_.]*$/;
export function cleanData({dir=resolve('data'),olderThanMs=0}={}){
 let removed=0;const now=Date.now();
 for(const name of readdirSync(dir)){if(!TEST_FILE.test(name))continue;const p=resolve(dir,name);try{if(now-statSync(p).mtimeMs<olderThanMs)continue;rmSync(p,{force:true});removed++;}catch{}}
 return removed;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)console.log(`removed ${cleanData()} test files from data/`);
