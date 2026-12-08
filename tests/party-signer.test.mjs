// Each party (supplier, buyer, surveyor) signs in its own signer with its own key, and only what it can check itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {rm,readFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {Keypair,PublicKey,Transaction,TransactionInstruction,SystemProgram} from '@solana/web3.js';
import {TOKEN_2022_PROGRAM_ID,AuthorityType,createThawAccountInstruction,createBurnInstruction,createSetAuthorityInstruction} from '@solana/spl-token';
import {createPartySigner,servePartySigner,startParties,ROLES} from '../server/party-signer.mjs';
import {evaluateClaim,makeClaimReceipt,fixturePayloads,demoKeys,exportDemoKeys} from '../server/claim-core.mjs';
import {buildRegistrationTransaction,buildLifecycleTransaction,authorityAddress,claimAddresses} from '../server/chain-registry.mjs';
import {writeFile} from 'node:fs/promises';

const dir=tmpdir(),run=randomUUID(),files=[];
const keyFile=role=>{const f=join(dir,`hw-party-${run}-${role}.json`);files.push(f);return f;};
test.after(()=>Promise.all(files.flatMap(f=>[f,f.replace(/.json$/,'')+'.state.json']).map(f=>rm(f,{force:true}))));
const signers=Object.fromEntries(await Promise.all(ROLES.map(async r=>[r,await createPartySigner({role:r,keyFile:keyFile(r)})])));
const trust=Object.fromEntries(ROLES.map(r=>[r,signers[r].identity().publicPem]));
for(const r of ROLES)assert.equal((await signers[r].pin({trust})).ok,true);
const now=Date.now();
const sigs=Object.fromEntries(await Promise.all(ROLES.map(async r=>[r,(await signers[r].packetSignatures({now})).signatures])));
const packets=fixturePayloads(now).map((payload,i)=>({payload,signatures:Object.fromEntries(ROLES.map(r=>[r,sigs[r][i]]))}));
const receiptFor=packet=>{const ev=evaluateClaim(packet,trust);assert.ok(ev.allowed);ev.trust=trust;return makeClaimReceipt(packet,ev);};
const receipt=receiptFor(packets[0]);
const keys={buyer:new PublicKey(signers.buyer.identity().solana),surveyor:new PublicKey(signers.surveyor.identity().solana)};
const desk=Keypair.generate(),purchaser=Keypair.generate().publicKey,blockhash='11111111111111111111111111111111',rent={registry:1,mint:1,authority:1};
const b64=tx=>tx.serialize({requireAllSignatures:false,verifySignatures:false}).toString('base64');
const regTx=async(over={})=>{const {tx}=await buildRegistrationTransaction({desk,purchaser,claimId:receipt.claimId,receiptHash:receipt.receiptHash,termsHash:receipt.termsHash,blockhash,rent,cosigners:keys,...over});tx.partialSign(desk);return tx;};

test('each party signs its own part of the demo packets, and together they pass every check',async()=>{
 assert.equal(evaluateClaim(packets[0],trust).allowed,true);
 for(const r of ROLES)assert.match(signers[r].identity().publicPem,/PUBLIC KEY/);
 assert.match((await signers.buyer.packetSignatures({now:now-3_600_000})).reason,/not current/);
});

test('registration needs both parties separately: each returns only its own signature, and both together verify',async()=>{
 const tx=await regTx();
 for(const r of ['buyer','surveyor']){const a=await signers[r].cosignRegister({tx:b64(tx),receipt});assert.equal(a.ok,true,a.reason);assert.equal(a.pubkey,keys[r].toBase58());tx.addSignature(keys[r],Buffer.from(a.signature,'base64'));}
 assert.ok(tx.verifySignatures());
 assert.match((await signers.supplier.cosignRegister({tx:b64(tx),receipt})).reason,/does not co-sign/);
});

test('a party refuses tampered receipts, other receipts, foreign members, extra programs and transfers from a party',async()=>{
 const s=signers.surveyor;
 assert.match((await s.cosignRegister({tx:b64(await regTx()),receipt:{...receipt,plan:{...receipt.plan,purchasePriceWon:1}}})).reason,/does not verify/);
 assert.match((await s.cosignRegister({tx:b64(await regTx({receiptHash:'0'.repeat(64)})),receipt})).reason,/not exactly/);
 assert.match((await s.cosignRegister({tx:b64(await regTx({cosigners:{buyer:Keypair.generate().publicKey,surveyor:keys.surveyor}})),receipt})).reason,/not exactly/);
 const extra=await regTx();extra.add(new TransactionInstruction({programId:Keypair.generate().publicKey,keys:[],data:Buffer.alloc(0)}));
 assert.match((await s.cosignRegister({tx:b64(extra),receipt})).reason,/Not a registration/);
 const drain=await regTx();drain.add(SystemProgram.transfer({fromPubkey:keys.buyer,toPubkey:desk.publicKey,lamports:1}));
 assert.match((await s.cosignRegister({tx:b64(drain),receipt})).reason,/Not a registration/);
});

test('attack: a registration cannot carry a thaw, burn or authority change aimed at another claim',async()=>{
 const other='MRO-HB-2026-527';
 const {mint,holderAccount}=await claimAddresses(desk.publicKey,purchaser,other);
 const otherAuthority=await authorityAddress(desk.publicKey,other);
 const harmful=[
  createThawAccountInstruction(holderAccount,mint,otherAuthority,[keys.buyer,keys.surveyor],TOKEN_2022_PROGRAM_ID),
  createBurnInstruction(holderAccount,mint,otherAuthority,1,[keys.buyer,keys.surveyor],TOKEN_2022_PROGRAM_ID),
  createSetAuthorityInstruction(mint,otherAuthority,AuthorityType.FreezeAccount,desk.publicKey,[keys.buyer,keys.surveyor],TOKEN_2022_PROGRAM_ID)];
 for(const ix of harmful){
  for(const r of ['buyer','surveyor']){
   // A known attack: keep the slot, the authority, the multisig and the memo, and slip the harmful instruction in
   // (907-915 bytes, which the old checks signed). A full 11-instruction registration plus extra accounts no longer fits.
   const real=await regTx();const t=new Transaction({feePayer:desk.publicKey,recentBlockhash:blockhash});
   t.add(real.instructions[0],real.instructions[1],real.instructions[2],ix,real.instructions[10]);t.partialSign(desk);
   const answer=await signers[r].cosignRegister({tx:b64(t),receipt});
   assert.equal(answer.ok,false,`${r} signed a registration carrying instruction ${ix.data[0]}`);assert.match(answer.reason,/Not a registration/);
   for(const at of [4,9]){const swapped=await regTx();swapped.instructions[at]=ix;let enc;try{enc=b64(swapped);}catch{continue;}
    assert.equal((await signers[r].cosignRegister({tx:enc,receipt})).ok,false);}
  }
 }
});

test('a party pins the trust registry and refuses a receipt from a registry where someone else holds its role',async()=>{
 const impostor=demoKeys();
 const fakeTrust={...trust,buyer:impostor.buyer.publicKey.export({type:'spki',format:'pem'}).toString()};
 assert.match((await signers.surveyor.pin({trust:fakeTrust})).reason,/differs/);
 assert.match((await signers.buyer.pin({trust:fakeTrust})).reason,/does not list this buyer/);
 const {createClaimFixtures}=await import('../server/claim-core.mjs');
 const other=createClaimFixtures(Date.now(),impostor);
 const ev=evaluateClaim(other.packets[0],other.trust);ev.trust=other.trust;
 assert.match((await signers.buyer.cosignRegister({tx:b64(await regTx()),receipt:makeClaimReceipt(other.packets[0],ev)})).reason,/does not verify/);
});

test('lifecycle: each party co-signs only this claim\'s exact action, for a claim it registered',async()=>{
 const {mint,holderAccount}=await claimAddresses(desk.publicKey,purchaser,receipt.claimId);
 const authority=await authorityAddress(desk.publicKey,receipt.claimId);
 const life=(action,over={})=>{const tx=buildLifecycleTransaction(action,{desk,mint,holderAccount,blockhash,authority,signers:[keys.buyer,keys.surveyor],claimId:receipt.claimId,...over});tx.partialSign(desk);return b64(tx);};
 for(const r of ['buyer','surveyor'])for(const a of ['freeze','thaw','release'])assert.equal((await signers[r].cosignLifecycle({tx:life(a),receipt,action:a})).ok,true,`${r} ${a}`);
 assert.match((await signers.buyer.cosignLifecycle({tx:life('release'),receipt,action:'freeze'})).reason,/not exactly/);
 assert.match((await signers.buyer.cosignLifecycle({tx:life('freeze',{authority:await authorityAddress(desk.publicKey,'MRO-HB-2026-999')}),receipt,action:'freeze'})).reason,/not exactly/);
 assert.match((await signers.buyer.cosignLifecycle({tx:life('freeze',{claimId:'MRO-HB-2026-042'}),receipt,action:'freeze'})).reason,/not exactly/);
 const otherHolder=(await claimAddresses(desk.publicKey,Keypair.generate().publicKey,receipt.claimId)).holderAccount;
 assert.match((await signers.buyer.cosignLifecycle({tx:life('freeze',{holderAccount:otherHolder}),receipt,action:'freeze'})).reason,/not exactly/);
 const burnTwo=Transaction.from(Buffer.from(life('release'),'base64'));burnTwo.instructions[0]=createBurnInstruction(holderAccount,mint,authority,2,[keys.buyer,keys.surveyor],TOKEN_2022_PROGRAM_ID);
 assert.match((await signers.buyer.cosignLifecycle({tx:b64(burnTwo),receipt,action:'release'})).reason,/not exactly/);
 // 1-of-2 freeze naming only this party: harmless (the chain refuses it); the devnet proof relies on it.
 assert.equal((await signers.buyer.cosignLifecycle({tx:life('freeze',{signers:[keys.buyer]}),receipt,action:'freeze'})).ok,true);
 assert.match((await signers.buyer.cosignLifecycle({tx:life('freeze',{signers:[keys.surveyor]}),receipt,action:'freeze'})).reason,/not exactly/);
 // The same claim driven by a different desk key.
 const otherDesk=Keypair.generate();const t=buildLifecycleTransaction('freeze',{desk:otherDesk,mint,holderAccount,blockhash,authority,signers:[keys.buyer,keys.surveyor],claimId:receipt.claimId});
 assert.match((await signers.buyer.cosignLifecycle({tx:b64(t),receipt,action:'freeze'})).reason,/different desk/);
});

test('consent and one receipt per claim: no packet for an unagreed claim id, no second receipt for a registered claim',async()=>{
 assert.match((await signers.buyer.packetSignatures({now:Date.now(),claimId:'MRO-HB-2026-700'})).reason,/not agreed/);
 await signers.buyer.agree('MRO-HB-2026-700');
 assert.equal((await signers.buyer.packetSignatures({now:Date.now(),claimId:'MRO-HB-2026-700'})).ok,true);
 // Same claim id, re-signed later: a different receipt for an already registered claim is refused.
 const later=Date.now()+1000;
 const again=fixturePayloads(later)[0];
 const packet={payload:again,signatures:Object.fromEntries(await Promise.all(ROLES.map(async r=>[r,(await signers[r].packetSignatures({now:later})).signatures[0]])))};
 const second=receiptFor(packet);assert.notEqual(second.receiptHash,receipt.receiptHash);
 const {tx}=await buildRegistrationTransaction({desk,purchaser,claimId:second.claimId,receiptHash:second.receiptHash,termsHash:second.termsHash,blockhash,rent,cosigners:keys});tx.partialSign(desk);
 assert.match((await signers.buyer.cosignRegister({tx:b64(tx),receipt:second})).reason,/different receipt/);
 // And no freeze, thaw or burn for a receipt this party never registered.
 assert.match((await signers.buyer.cosignLifecycle({tx:b64(tx),receipt:second,action:'freeze'})).reason,/did not register/);
});

test('the HTTP address refuses callers without the token',async()=>{
 const server=await servePartySigner(signers.buyer,{token:'t'.repeat(24)});
 try{const url=`http://127.0.0.1:${server.address().port}/identity`;
  assert.equal((await fetch(url,{method:'POST'})).status,401);
  assert.equal((await fetch(url,{method:'POST',headers:{authorization:'Bearer '+'t'.repeat(24)}}).then(r=>r.json())).role,'buyer');
 }finally{server.close();}
});

test('startParties runs three separate processes, migrates a legacy combined key file per role, then deletes it',async()=>{
 const legacy=keyFile('legacy');const roles=demoKeys();await writeFile(legacy,JSON.stringify(exportDemoKeys(roles)));
 const parties=await startParties({keyFileFor:r=>keyFile('proc-'+r),legacyFile:legacy,env:{...process.env,HW_BUYER_SIGNER_URL:'',HW_SURVEYOR_SIGNER_URL:'',HW_SUPPLIER_SIGNER_URL:''}});
 try{
  for(const r of ROLES){assert.equal(parties.trust[r],roles[r].publicKey.export({type:'spki',format:'pem'}).toString(),r+' key kept');const own=JSON.parse(await readFile(keyFile('proc-'+r),'utf8'));assert.equal(own.role,r);assert.equal(Object.keys(own).sort().join(),'privateKey,role','key file holds the key only; records live in a separate state file');}
  assert.equal(existsSync(legacy),false,'combined file retired');
  const [p]=await parties.packets();assert.equal(evaluateClaim(p,parties.trust).allowed,true);
 }finally{parties.stop();}
});

test('attack: no second claim token for a registered claim via another desk, namespace or purchaser',async()=>{
 // The receipt was registered earlier in this file by desk/purchaser in the real (empty) namespace.
 const sign=async(over={})=>{const {tx}=await buildRegistrationTransaction({desk,purchaser,claimId:receipt.claimId,receiptHash:receipt.receiptHash,termsHash:receipt.termsHash,blockhash,rent,cosigners:keys,...over});tx.partialSign(over.desk??desk);return tx;};
 for(const r of ['buyer','surveyor']){
  const deskB=Keypair.generate();
  assert.match((await signers[r].cosignRegister({tx:b64(await sign({desk:deskB})),receipt})).reason,/different desk/,'other desk key');
  assert.match((await signers[r].cosignRegister({tx:b64(await sign({ns:'beef'})),receipt,ns:'beef'})).reason,/test namespaces are refused/,'namespace on a real signer');
  assert.match((await signers[r].cosignRegister({tx:b64(await sign({purchaser:Keypair.generate().publicKey})),receipt})).reason,/different purchaser/,'other purchaser');
  // The identical registration (a retry) is still signed, and the original record is unchanged.
  assert.equal((await signers[r].cosignRegister({tx:b64(await sign()),receipt})).ok,true,'retry');
 }
 // Lifecycle on the original token still works after all those refusals: nothing was overwritten.
 const {mint,holderAccount}=await claimAddresses(desk.publicKey,purchaser,receipt.claimId);
 const tx=buildLifecycleTransaction('freeze',{desk,mint,holderAccount,blockhash,authority:await authorityAddress(desk.publicKey,receipt.claimId),signers:[keys.buyer,keys.surveyor],claimId:receipt.claimId});tx.partialSign(desk);
 assert.equal((await signers.buyer.cosignLifecycle({tx:b64(tx),receipt,action:'freeze'})).ok,true);
});

test('a test-ledger signer accepts a test namespace, once per namespace, and still refuses another receipt there',async()=>{
 const files={};const testSigners=Object.fromEntries(await Promise.all(ROLES.map(async r=>[r,await createPartySigner({role:r,keyFile:files[r]=keyFile('tl-'+r),testLedger:true})])));
 const t=Object.fromEntries(ROLES.map(r=>[r,testSigners[r].identity().publicPem]));for(const r of ROLES)await testSigners[r].pin({trust:t});
 const k={buyer:new PublicKey(testSigners.buyer.identity().solana),surveyor:new PublicKey(testSigners.surveyor.identity().solana)};
 const mk=async when=>{const sig=Object.fromEntries(await Promise.all(ROLES.map(async r=>[r,(await testSigners[r].packetSignatures({now:when})).signatures[0]])));const packet={payload:fixturePayloads(when)[0],signatures:sig};const ev=evaluateClaim(packet,t);ev.trust=t;return makeClaimReceipt(packet,ev);};
 const one=await mk(Date.now()),two=await mk(Date.now()+5);
 const reg=async(rc,ns)=>{const {tx}=await buildRegistrationTransaction({desk,purchaser,claimId:rc.claimId,receiptHash:rc.receiptHash,termsHash:rc.termsHash,blockhash,rent,ns,cosigners:k});tx.partialSign(desk);return testSigners.buyer.cosignRegister({tx:b64(tx),receipt:rc,ns});};
 assert.equal((await reg(one,'cafe')).ok,true);
 assert.match((await reg(two,'cafe')).reason,/different receipt/);
 assert.equal((await reg(two,'d00d')).ok,true,'a fresh test ledger');
 const {tx:plain}=await buildRegistrationTransaction({desk,purchaser,claimId:one.claimId,receiptHash:one.receiptHash,termsHash:one.termsHash,blockhash,rent,cosigners:k});plain.partialSign(desk);
 assert.match((await testSigners.buyer.cosignRegister({tx:b64(plain),receipt:one,ns:'xyz!'})).reason,/Bad namespace/);
});

test('concurrent registrations of one claim under different desk keys: exactly one is co-signed, and the key file stays intact',async()=>{
 const claimId='MRO-HB-2026-801';
 for(const r of ROLES)await signers[r].agree(claimId);
 const when=Date.now();
 const packet={payload:fixturePayloads(when,claimId)[0],signatures:Object.fromEntries(await Promise.all(ROLES.map(async r=>[r,(await signers[r].packetSignatures({now:when,claimId})).signatures[0]])))};
 const rc=receiptFor(packet);
 const attempt=async signer=>{const d=Keypair.generate();const {tx}=await buildRegistrationTransaction({desk:d,purchaser:Keypair.generate().publicKey,claimId,receiptHash:rc.receiptHash,termsHash:rc.termsHash,blockhash,rent,cosigners:keys});tx.partialSign(d);return signer.cosignRegister({tx:b64(tx),receipt:rc});};
 // A second signer instance on the same key file stands in for a second process of the same party.
 const twin=await createPartySigner({role:'buyer',keyFile:files[ROLES.indexOf('buyer')]});
 const answers=await Promise.all([...Array(6)].map((_,i)=>attempt(i%2?twin:signers.buyer)));
 assert.equal(answers.filter(a=>a.ok).length,1,JSON.stringify(answers.map(a=>a.code||'ok')));
 assert.ok(answers.filter(a=>!a.ok).every(a=>a.code==='other-desk'||a.code==='other-purchaser'));
 const own=JSON.parse(await readFile(files[ROLES.indexOf('buyer')],'utf8'));assert.equal(Object.keys(own).sort().join(),'privateKey,role');
});
