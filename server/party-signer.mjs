// One signer per party: supplier, buyer and surveyor each run as their own process with their own key file and their
// own HTTP address. The desk server never loads a party key; it asks each party for that party's signature only.
//
// What a party signer will sign, and nothing else:
//   - demo packets: it rebuilds the fixture payloads itself (fixturePayloads) and signs those, so the desk cannot get a
//     signature over a payload of its choosing. The desk chooses only the issue time, and a claim id other than the four
//     demo fixtures only if this party's operator agreed to it beforehand (`--agree <claimId>`, outside the desk's reach);
//   - registration (buyer, surveyor): the party rebuilds the exact registration transaction itself from the receipt, the
//     pinned keys and the desk's fee payer, and signs only if the desk's transaction is byte-for-byte that message. So no
//     extra instruction, no other claim's accounts and no other amounts can ride along. The receipt must verify against
//     the pinned trust registry and carry this party's own packet signature. The party records the receipt hash, desk
//     key and purchaser the first time it registers a claim, never overwrites that record, and refuses that claim id
//     with any other receipt, desk key or purchaser. So the buyer and surveyor never co-sign a second claim token for
//     the same holdback, from this desk or any other. Namespaces are accepted only by test-ledger signers;
//   - freeze, thaw or burn (buyer, surveyor): only for a claim this party registered, rebuilt exactly from its own record
//     (this claim's mint, the recorded purchaser's holder account, this claim's multisig, burn amount 1, matching memo).
//     A transaction naming this party as the only multisig signer is also signed: the chain refuses it (1 of 2), and the
//     devnet proof uses it to show that.
// Signers do not read chain state, so they will re-sign the identical registration (a retry) or a burn of a frozen
// token; Solana's own programs refuse both (see the devnet proof).
//
// Run standalone (e.g. on another laptop):  node server/party-signer.mjs --role surveyor --key party-surveyor.json --port 4372
// then start the desk with HW_SURVEYOR_SIGNER_URL=http://<host>:4372 and the same HW_PARTY_TOKEN on both sides.
// Operator consent for a new claim id:       node server/party-signer.mjs --role buyer --key party-buyer.json --agree MRO-HB-2026-123
// Plain HTTP with a shared token is a demo transport; a real deployment would use TLS or each party's own wallet.
import http from 'node:http';
import {readFile,writeFile,rename,rm,open,stat} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {resolve,basename} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {randomBytes,generateKeyPairSync,createPrivateKey,createPublicKey,verify} from 'node:crypto';
import {Transaction,PublicKey,SystemProgram,SystemInstruction} from '@solana/web3.js';
import {fixturePayloads,signPayload,publicPem,verifyClaimReceipt,canonical,equalToken} from './claim-core.mjs';
import {authorityAddress,claimAddresses,buildRegistrationTransaction,buildLifecycleTransaction,solanaSignerFromEd25519,solanaKeyFromPem} from './chain-registry.mjs';

export const ROLES=['supplier','buyer','surveyor'];
const COSIGNERS=['buyer','surveyor'];
const ACTIONS=['freeze','thaw','release'];
const CLAIM_ID=/^MRO-HB-2026-\d{3}$/;
// The four demo fixture claims (cases A-D) are agreed by every party; any other claim id needs operator consent.
export const FIXTURE_CLAIMS=fixturePayloads(0).map(p=>p.claimId);
const MAX_CLOCK_SKEW=10*60_000;

// ---------- signer (runs inside the party's own process) ----------
// testLedger: only for isolated test/demo ledgers started by the desk in HW_TEST_DB mode. There a claim id may be
// registered once per test namespace; a normal signer accepts no namespace, so each claim id is registered once, ever.
export async function createPartySigner({role,keyFile,legacyFile,testLedger=false}){
 if(!ROLES.includes(role))throw new Error('Unknown role.');
 let migrated=false;
 // The private key and the party's mutable records live in separate files. Records are written atomically (temp file
 // + rename) and every check-then-record decision runs under one lock (in-process queue + an exclusive lock file shared
 // by every process of this party), so concurrent requests cannot both pass a check, and a crash can never damage a key.
 const stateFile=keyFile.replace(/\.json$/,'')+'.state.json',lockFile=stateFile+'.lock';
 const sleep=ms=>new Promise(r=>setTimeout(r,ms));
 async function atomicWrite(file,data){
  const tmp=`${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  await writeFile(tmp,data,{mode:0o600});
  for(let i=0;;i++){try{await rename(tmp,file);return;}catch(e){if(i>=40||!['EPERM','EACCES','EBUSY'].includes(e.code)){await rm(tmp,{force:true});throw e;}await sleep(5*(i+1));}}
 }
 let queue=Promise.resolve();
 async function fileLock(fn){
  const started=Date.now(),owner=`${process.pid}-${randomBytes(8).toString('hex')}`;
  for(;;){
   try{const h=await open(lockFile,'wx');await h.writeFile(owner);await h.close();break;}
   catch(e){
    if(e.code!=='EEXIST')throw e;
    // A lock left by a crashed process is moved aside (atomic), so two waiters cannot both clear it and both proceed.
    try{if(Date.now()-(await stat(lockFile)).mtimeMs>15_000)await rename(lockFile,`${lockFile}.stale-${owner}`).then(()=>rm(`${lockFile}.stale-${owner}`,{force:true}));}catch{}
    if(Date.now()-started>20_000)throw new Error('Party state is locked.');
    await sleep(10);
   }
  }
  // Release only a lock this call still owns.
  try{return await fn();}finally{try{if(await readFile(lockFile,'utf8')===owner)await rm(lockFile,{force:true});}catch{}}
 }
 const withLock=fn=>{const run=queue.then(()=>fileLock(fn));queue=run.catch(()=>{});return run;};
 if(!existsSync(keyFile)){
  // One-time migration from the old combined demo key file: take only this party's key, so saved receipts keep verifying.
  const legacy=legacyFile&&existsSync(legacyFile)?JSON.parse(await readFile(legacyFile,'utf8')):null;
  const pem=legacy?.[role]??generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'pem'}).toString();
  migrated=!!legacy?.[role];
  try{await writeFile(keyFile,JSON.stringify({role,privateKey:pem}),{mode:0o600,flag:'wx'});}catch(e){if(e.code!=='EEXIST')throw e;migrated=false;}
 }
 const keyData=JSON.parse(await readFile(keyFile,'utf8'));
 if(keyData.role!==role)throw new Error('Key file belongs to another role.');
 // Older key files also carried the records; move them to the state file once and leave the key file key-only.
 if(keyData.peers!==undefined||keyData.agreed||keyData.registered)await withLock(async()=>{
  if(!existsSync(stateFile))await atomicWrite(stateFile,JSON.stringify({peers:keyData.peers??null,agreed:keyData.agreed??[],registered:keyData.registered??{}}));
  await atomicWrite(keyFile,JSON.stringify({role,privateKey:keyData.privateKey}));
 });
 const load=async()=>{const s={peers:null,agreed:[],registered:{},...(existsSync(stateFile)?JSON.parse(await readFile(stateFile,'utf8')):{})};
  // Records written before namespaces were pinned used the key '|<claimId>'.
  for(const k of Object.keys(s.registered))if(k.startsWith('|')&&!s.registered[k.slice(1)]){s.registered[k.slice(1)]=s.registered[k];delete s.registered[k];}
  return s;};
 const recordKey=(ns,claimId)=>ns?`${ns}|${claimId}`:claimId;
 const badNamespace=ns=>typeof ns!=='string'?'Bad namespace.':ns===''?null:!testLedger?'This party signs real claims only; test namespaces are refused.':/^[a-f0-9]{4}$/.test(ns)?null:'Bad namespace.';
 // Only call inside withLock.
 const update=async fn=>{const s=await load();fn(s);await atomicWrite(stateFile,JSON.stringify(s));return s;};
 const privateKey=createPrivateKey(keyData.privateKey),pem=publicPem(createPublicKey(privateKey));
 const solana=COSIGNERS.includes(role)?solanaSignerFromEd25519(privateKey):null;
 // code: short reason code the desk UI can translate (trust, consent, receipt, not-signed, transaction, other-receipt,
 // not-registered, other-desk, role).
 const refuse=(reason,code='transaction')=>({ok:false,reason,code});

 // Pin the other parties' public keys on first contact; afterwards a different registry is refused.
 const pin=args=>withLock(()=>pinUnlocked(args));
 async function pinUnlocked({trust}={}){
  if(!trust||ROLES.some(r=>typeof trust[r]!=='string'))return refuse('Trust registry must name supplier, buyer and surveyor.','trust');
  if(trust[role]!==pem)return refuse(`Trust registry does not list this ${role} key.`,'trust');
  try{for(const r of ROLES)createPublicKey(trust[r]);}catch{return refuse('Trust registry has an unreadable key.','trust');}
  const want=Object.fromEntries(ROLES.map(r=>[r,trust[r]]));
  const s=await load();
  if(s.peers&&canonical(s.peers)!==canonical(want))return refuse('Trust registry differs from the one this party pinned.','trust');
  if(!s.peers)await update(x=>{x.peers=want;});
  return {ok:true};
 }
 // Operator action only (CLI or in-process); never reachable over HTTP.
 async function agree(claimId){if(!CLAIM_ID.test(claimId))throw new Error('Bad claim id.');await withLock(()=>update(s=>{if(!s.agreed.includes(claimId))s.agreed.push(claimId);}));return {ok:true};}
 async function packetSignatures({now,claimId}={}){
  if(!Number.isSafeInteger(now)||Math.abs(now-Date.now())>MAX_CLOCK_SKEW)return refuse('Issue time is not current.','consent');
  if(claimId!==undefined){
   if(!CLAIM_ID.test(claimId))return refuse('Bad claim id.','consent');
   if(!FIXTURE_CLAIMS.includes(claimId)&&!(await load()).agreed.includes(claimId))return refuse(`This ${role} has not agreed to claim ${claimId}.`,'consent');
  }
  return {ok:true,signatures:fixturePayloads(now,claimId).map(p=>signPayload(p,privateKey))};
 }
 // The receipt must verify against the pinned registry and carry this party's own signature over the packet.
 function checkReceipt(s,receipt){
  if(!s.peers)return 'No pinned trust registry yet.';
  if(!receipt||typeof receipt!=='object')return 'No receipt supplied.';
  const v=verifyClaimReceipt(receipt,s.peers);
  if(!v.valid)return `Receipt does not verify: ${v.issues.join(', ')}`;
  try{if(!verify(null,Buffer.from(canonical(receipt.packet.payload)),createPublicKey(pem),Buffer.from(receipt.packet.signatures[role],'base64')))return `This ${role} did not sign the claim packet.`;}
  catch{return `This ${role} did not sign the claim packet.`;}
  return null;
 }
 const pinnedCosigners=s=>({buyer:solanaKeyFromPem(s.peers.buyer),surveyor:solanaKeyFromPem(s.peers.surveyor)});
 const decode=b64=>{try{return Transaction.from(Buffer.from(b64,'base64'));}catch{return null;}};
 const sameMessage=(a,b)=>{try{return a.serializeMessage().equals(b.serializeMessage());}catch{return false;}};
 const signOwn=tx=>{tx.partialSign(solana);return {ok:true,pubkey:solana.publicKey.toBase58(),signature:tx.signatures.find(s=>s.publicKey.equals(solana.publicKey)).signature.toString('base64')};};

 // The whole check, record and sign runs under the lock: of N concurrent requests for one claim, only one can record it.
 const cosignRegister=args=>withLock(()=>cosignRegisterUnlocked(args));
 async function cosignRegisterUnlocked({tx:txB64,receipt,ns=''}={}){
  if(!solana)return refuse(`A ${role} does not co-sign on-chain.`,'role');
  const nsBad=badNamespace(ns);if(nsBad)return refuse(nsBad);
  const s=await load();
  const bad=checkReceipt(s,receipt);if(bad)return refuse(bad,/did not sign/.test(bad)?'not-signed':'receipt');
  // One registration per claim per party, across every desk key: never a second token for the same holdback.
  const prior=s.registered[recordKey(ns,receipt.claimId)];
  if(prior&&prior.receiptHash!==receipt.receiptHash)return refuse('This party already registered a different receipt for this claim.','other-receipt');
  const tx=decode(txB64);if(!tx||!tx.feePayer||!tx.recentBlockhash)return refuse('Unreadable transaction.');
  if(tx.instructions.length!==11)return refuse('Not a registration transaction.');
  // Read only the free inputs (purchaser, rent amounts) from the desk's transaction; everything else is rebuilt here.
  let purchaser,rent;
  try{
   purchaser=tx.instructions[7].keys[2].pubkey;
   const lamports=i=>SystemInstruction.decodeCreateWithSeed(tx.instructions[i]).lamports;
   rent={registry:lamports(0),authority:lamports(1),mint:lamports(3)};
  }catch{return refuse('Not a registration transaction.');}
  const cosigners=pinnedCosigners(s);
  if([cosigners.buyer,cosigners.surveyor].some(k=>k.equals(tx.feePayer)||k.equals(purchaser)))return refuse('Parties never pay fees or hold the claim token.');
  let expected;
  try{({tx:expected}=await buildRegistrationTransaction({desk:tx.feePayer,purchaser,claimId:receipt.claimId,receiptHash:receipt.receiptHash,termsHash:receipt.termsHash,blockhash:tx.recentBlockhash,rent,ns,cosigners}));}
  catch{return refuse('Could not rebuild the registration.');}
  if(!sameMessage(tx,expected))return refuse('The transaction is not exactly this claim\'s registration.');
  if(prior&&prior.desk!==tx.feePayer.toBase58())return refuse('A different desk already registered this claim with this party.','other-desk');
  if(prior&&prior.purchaser!==purchaser.toBase58())return refuse('This claim was registered for a different purchaser.','other-purchaser');
  // Recorded once and never overwritten; a repeat of the identical registration (e.g. a retry) is signed again.
  if(!prior)await update(x=>{x.registered[recordKey(ns,receipt.claimId)]={receiptHash:receipt.receiptHash,desk:tx.feePayer.toBase58(),purchaser:purchaser.toBase58()};});
  return signOwn(tx);
 }
 async function cosignLifecycle({tx:txB64,receipt,action,ns=''}={}){
  if(!solana)return refuse(`A ${role} does not co-sign on-chain.`,'role');
  if(!ACTIONS.includes(action))return refuse('Unknown action.');
  const s=await load();
  const bad=checkReceipt(s,receipt);if(bad)return refuse(bad,/did not sign/.test(bad)?'not-signed':'receipt');
  const nsBad=badNamespace(ns);if(nsBad)return refuse(nsBad);
  const record=s.registered[recordKey(ns,receipt.claimId)];
  if(!record||record.receiptHash!==receipt.receiptHash)return refuse('This party did not register this claim.','not-registered');
  const tx=decode(txB64);if(!tx||!tx.feePayer||!tx.recentBlockhash)return refuse('Unreadable transaction.');
  if(tx.feePayer.toBase58()!==record.desk)return refuse('A different desk registered this claim.','other-desk');
  const desk=tx.feePayer,cosigners=pinnedCosigners(s);
  const {mint,holderAccount}=await claimAddresses(desk,new PublicKey(record.purchaser),receipt.claimId,ns);
  const authority=await authorityAddress(desk,receipt.claimId,ns);
  const build=signers=>buildLifecycleTransaction(action,{desk,mint,holderAccount,blockhash:tx.recentBlockhash,authority,signers,claimId:receipt.claimId});
  if(!sameMessage(tx,build([cosigners.buyer,cosigners.surveyor]))&&!sameMessage(tx,build([solana.publicKey])))return refuse('The transaction is not exactly this claim\'s '+action+'.');
  return signOwn(tx);
 }
 const identity=()=>({ok:true,role,publicPem:pem,solana:solana?.publicKey.toBase58()??null,migrated});
 return {role,identity,pin,agree,packetSignatures,cosignRegister,cosignLifecycle};
}

// ---------- HTTP surface of one party ----------
export function servePartySigner(signer,{token,host='127.0.0.1',port=0}={}){
 const routes={'/identity':()=>signer.identity(),'/pin':b=>signer.pin(b),'/packet-signatures':b=>signer.packetSignatures(b),'/cosign/register':b=>signer.cosignRegister(b),'/cosign/lifecycle':b=>signer.cosignLifecycle(b)};
 const server=http.createServer(async(req,res)=>{
  const send=(code,obj)=>{res.writeHead(code,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(obj));};
  const route=routes[req.url];
  if(req.method!=='POST'||!route)return send(404,{ok:false,reason:'Not found.'});
  if(!equalToken(String(req.headers.authorization||''),`Bearer ${token}`))return send(401,{ok:false,reason:'Not authorised.'});
  let raw='';for await(const c of req){raw+=c;if(raw.length>256_000)return send(413,{ok:false,reason:'Too large.'});}
  let body;try{body=raw?JSON.parse(raw):{};}catch{return send(400,{ok:false,reason:'Bad JSON.'});}
  try{send(200,await route(body));}catch{send(500,{ok:false,reason:'Signer error.'});}
 });
 // Callers may pause between requests (e.g. while an operator command runs); keep idle connections open well past that.
 server.keepAliveTimeout=120_000;server.headersTimeout=125_000;
 return new Promise(r=>server.listen(port,host,()=>r(server)));
}

// ---------- desk-side client: start (or connect to) all three parties ----------
// Local parties are forked as separate processes on random loopback ports; HW_<ROLE>_SIGNER_URL points at a remote one.
export async function startParties({keyFileFor,legacyFile,testLedger=false,env=process.env,timeoutMs=15_000}){
 const {fork}=await import('node:child_process');
 const children=[];
 const stop=()=>{for(const c of children)if(c.exitCode===null)c.kill();};
 const clients={};
 try{
  for(const role of ROLES){
   const remote=env[`HW_${role.toUpperCase()}_SIGNER_URL`];
   let url,token;
   if(remote){if(!env.HW_PARTY_TOKEN)throw new Error(`HW_PARTY_TOKEN is required with a remote ${role} signer.`);url=remote.replace(/\/$/,'');token=env.HW_PARTY_TOKEN;}
   else{
    token=randomBytes(24).toString('base64url');
    const child=fork(fileURLToPath(import.meta.url),['--role',role,'--key',keyFileFor(role),...(legacyFile?['--legacy',legacyFile]:[]),...(testLedger?['--test-ledger']:[]),'--port','0'],{env:{...env,HW_PARTY_TOKEN:token},stdio:['ignore','ignore','inherit','ipc']});
    children.push(child);
    const port=await new Promise((ok,fail)=>{const t=setTimeout(()=>fail(new Error(`${role} signer did not start.`)),timeoutMs);child.once('message',m=>{clearTimeout(t);m?.port?ok(m.port):fail(new Error(`${role} signer failed: ${m?.error||'unknown'}`));});child.once('exit',()=>{clearTimeout(t);fail(new Error(`${role} signer exited.`));});});
    url=`http://127.0.0.1:${port}`;
   }
   clients[role]=async(path,body={},retry=true)=>{try{const r=await fetch(url+path,{method:'POST',headers:{'content-type':'application/json',authorization:`Bearer ${token}`},body:JSON.stringify(body),signal:AbortSignal.timeout(timeoutMs)});return await r.json();}catch(e){if(retry&&e?.cause?.code==='ECONNRESET')return clients[role](path,body,false);return {ok:false,reason:`The ${role} signer did not answer (${e?.cause?.code||e?.name||"error"}).`};}};
  }
  const ids=Object.fromEntries(await Promise.all(ROLES.map(async r=>[r,await clients[r]('/identity')])));
  for(const r of ROLES)if(!ids[r]?.ok||ids[r].role!==r)throw new Error(`The ${r} signer did not identify itself.`);
  const trust=Object.fromEntries(ROLES.map(r=>[r,ids[r].publicPem]));
  for(const r of ROLES){const p=await clients[r]('/pin',{trust});if(!p.ok)throw new Error(`The ${r} signer refused the trust registry: ${p.reason}`);}
  const keys={buyer:new PublicKey(ids.buyer.solana),surveyor:new PublicKey(ids.surveyor.solana)};
  for(const r of COSIGNERS)if(!solanaKeyFromPem(trust[r]).equals(keys[r]))throw new Error(`On-chain ${r} key does not match the trust registry.`);
  // Each party has its own key file now, so the combined legacy file (all three keys in one place) is removed once every
  // party confirms it copied its key from it; otherwise it is set aside untouched for a person to check.
  if(legacyFile&&existsSync(legacyFile)){if(ROLES.every(r=>ids[r].migrated))await rm(legacyFile,{force:true});else await rename(legacyFile,legacyFile.replace(/\.json$/,'')+'.unmigrated-'+Date.now()+'.json').catch(()=>{});}

  // Demo packets: each party signs its own rebuild of the same fixture payloads.
  async function packets({now=Date.now(),claimId}={}){
   const sigs=Object.fromEntries(await Promise.all(ROLES.map(async r=>[r,await clients[r]('/packet-signatures',{now,claimId})])));
   for(const r of ROLES)if(!sigs[r]?.ok)throw new Error(`The ${r} signer refused the demo packets: ${sigs[r]?.reason}`);
   return fixturePayloads(now,claimId).map((payload,i)=>({payload,signatures:Object.fromEntries(ROLES.map(r=>[r,sigs[r].signatures[i]]))}));
  }
  // Collects co-signatures from the named parties (default both) and attaches each after checking whose it is.
  async function cosign(kind,tx,{receipt,action,ns}={},roles=COSIGNERS){
   const b64=tx.serialize({requireAllSignatures:false,verifySignatures:false}).toString('base64');
   const answers=await Promise.all(roles.map(r=>clients[r](kind==='register'?'/cosign/register':'/cosign/lifecycle',{tx:b64,receipt,action,ns})));
   for(const [i,a] of answers.entries()){
    if(!a?.ok)return {ok:false,reason:`${roles[i]}: ${a?.reason||'no answer'}`,code:a?.code||'unavailable',role:roles[i]};
    if(a.pubkey!==keys[roles[i]].toBase58())return {ok:false,reason:`${roles[i]}: answered with another key.`};
    tx.addSignature(keys[roles[i]],Buffer.from(a.signature,'base64'));
   }
   return {ok:true};
  }
  return {trust,keys,packets,cosign,stop,remote:Object.fromEntries(ROLES.map(r=>[r,!!env[`HW_${r.toUpperCase()}_SIGNER_URL`]]))};
 }catch(error){stop();throw error;}
}

// ---------- process entry ----------
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const arg=n=>{const i=process.argv.indexOf(`--${n}`);return i>0?process.argv[i+1]:undefined;};
 const role=arg('role'),keyArg=arg('key');
 try{
  if(!ROLES.includes(role))throw new Error('--role must be supplier, buyer or surveyor.');
  if(!keyArg||basename(keyArg)!==keyArg&&!process.send)throw new Error('--key must be a plain file name in data/.');
  if(arg('agree')){const signer=await createPartySigner({role,keyFile:resolve('data',keyArg)});await signer.agree(arg('agree'));console.log(`${role} agreed to ${arg('agree')}`);process.exit(0);}
  const token=process.env.HW_PARTY_TOKEN;if(!token||token.length<16)throw new Error('HW_PARTY_TOKEN (16+ chars) is required.');
  const keyFile=process.send?keyArg:resolve('data',keyArg),legacy=arg('legacy');
  const signer=await createPartySigner({role,keyFile,legacyFile:legacy,testLedger:process.argv.includes('--test-ledger')});
  const server=await servePartySigner(signer,{token,host:process.send?'127.0.0.1':(process.env.HW_PARTY_HOST||'127.0.0.1'),port:Number(arg('port')||0)});
  const port=server.address().port;
  if(process.send){process.send({port});process.on('disconnect',()=>process.exit(0));}
  else console.log(`${role} signer listening on ${server.address().address}:${port}`);
 }catch(error){if(process.send)process.send({error:error.message});else console.error(error.message);process.exit(1);}
}
