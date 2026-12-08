// Offline verifier for an exported Hullwoven claim receipt.
import {readFile} from 'node:fs/promises';
import {verifyClaimReceipt} from '../server/claim-core.mjs';
const [file,trustFile]=process.argv.slice(2);
if(!file){console.error('Usage: npm run verify -- receipt.json [independent-trust.json]');process.exit(2);}
try{
 const receipt=JSON.parse(await readFile(file,'utf8'));
 const trust=trustFile?JSON.parse(await readFile(trustFile,'utf8')):undefined;
 const result=verifyClaimReceipt(receipt,trust);
 console.log(JSON.stringify({...result,trustSource:trust?'independent registry file':'keys embedded in receipt (internal consistency only)'},null,2));
 process.exitCode=result.valid?0:1;
}catch(error){console.error('Could not read a valid receipt: '+error.message);process.exitCode=1;}
