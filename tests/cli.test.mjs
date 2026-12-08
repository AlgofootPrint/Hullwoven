import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createClaimFixtures,evaluateClaim,makeClaimReceipt} from '../server/claim-core.mjs';
test('standalone verifier accepts a genuine receipt and exits nonzero for changed arithmetic',()=>{
 const directory=mkdtempSync(join(tmpdir(),'hullwoven-'));
 try{
  const {packets,trust}=createClaimFixtures();const evaluation=evaluateClaim(packets[0],trust);evaluation.trust=trust;const receipt=makeClaimReceipt(packets[0],evaluation);
  const path=join(directory,'receipt.json'),registry=join(directory,'trust.json');
  writeFileSync(path,JSON.stringify(receipt));writeFileSync(registry,JSON.stringify(trust));
  const valid=spawnSync(process.execPath,['scripts/verify-receipt.mjs',path,registry],{encoding:'utf8'});assert.equal(valid.status,0);assert.equal(JSON.parse(valid.stdout).valid,true);
  receipt.plan.supplierNetAdvanceWon+=1;writeFileSync(path,JSON.stringify(receipt));
  const invalid=spawnSync(process.execPath,['scripts/verify-receipt.mjs',path,registry],{encoding:'utf8'});assert.equal(invalid.status,1);assert.equal(JSON.parse(invalid.stdout).valid,false);
 }finally{rmSync(directory,{recursive:true,force:true});}
});
