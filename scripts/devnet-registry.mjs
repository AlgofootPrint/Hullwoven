// Live proof of the on-chain claim registry. Uses the demo desk key in data/solana-desk.json (devnet only).
// This script never loads a party key. Supplier, buyer and surveyor sign through their own signer processes
// (server/party-signer.mjs), exactly as the desk app does; the refusals below are built from what each party will sign.
//   1. each party signs a fresh claim packet; the desk verifies it, makes its receipt and registers it on-chain
//   2. a second registration (still co-signed by both parties) is sent straight to the chain and Solana rejects it
//   3. co-signing: a desk-only freeze, and a freeze carrying only the buyer's signature (1 of 2), are rejected by Token-2022
//   4. lifecycle (buyer + surveyor co-sign): freeze (defect upheld) -> refused redeem while frozen -> thaw (defect rejected) -> redeem (burn) -> refused second redeem
// Writes test-results/evidence/solana-registry-<cluster>.json. Refuses mainnet.
import {Connection,PublicKey,Keypair,Transaction,SystemProgram,VersionedTransaction} from '@solana/web3.js';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {getMintLen} from '@solana/spl-token';
import {evaluateClaim,makeClaimReceipt,termsHash} from '../server/claim-core.mjs';
import {loadChainIdentities,createChainRegistry,buildRegistrationTransaction,buildLifecycleTransaction,solanaKeyFromPem,receiptHashFromMemo,DEVNET_RPC,MINT_EXTENSIONS} from '../server/chain-registry.mjs';
import {startParties} from '../server/party-signer.mjs';
import {spawnSync} from 'node:child_process';

const rpc=process.env.HW_SOLANA_RPC||DEVNET_RPC;
if(/mainnet/i.test(rpc))throw new Error('Refusing mainnet.');
const connection=new Connection(rpc,{commitment:'confirmed'});
// Same party signers and key files as the desk app; the script only talks to them.
const parties=await startParties({keyFileFor:role=>resolve('data',`party-${role}.json`),legacyFile:resolve('data/demo-signer-keys.json')});
const {trust,keys}=parties;
const cosigners={...keys,sign:(kind,tx,context)=>parties.cosign(kind,tx,context)};
const identities={...await loadChainIdentities(resolve('data/solana-desk.json')),cosigners};
const registry=createChainRegistry({rpc,identities,connection});

// A fresh claim id per run so the proof never collides with the desk UI's claim. Each party's operator first agrees to it
// with that party's own command (the desk cannot), then each party signs its own copy of the packet.
const claimId=`MRO-HB-2026-${String(100+Math.floor(Math.random()*800)).padStart(3,'0')}`;
for(const role of ['supplier','buyer','surveyor']){const r=spawnSync(process.execPath,['server/party-signer.mjs','--role',role,'--key',`party-${role}.json`,'--agree',claimId],{encoding:'utf8'});if(r.status!==0)throw new Error(`${role} consent failed: ${r.stderr}`);}
const [packet]=await parties.packets({claimId});
const evaluation=evaluateClaim(packet,trust);
if(!evaluation.allowed)throw new Error('Fixture claim did not pass checks: '+evaluation.checks.filter(c=>!c.pass).map(c=>c.id));
evaluation.trust=trust;
const receipt=makeClaimReceipt(packet,evaluation);
const report={at:new Date().toISOString(),rpc,status:await registry.status(),claimId,receiptId:receipt.id,receiptHash:receipt.receiptHash,termsHash,partyKeysLoadedByScript:false,steps:[]};
// Confirmation may report an on-chain failure either as value.err or by throwing it; normalise both.
const confirm=async(signature,bh)=>{try{return await connection.confirmTransaction({signature,...bh},'confirmed');}catch(e){if(e?.message&&typeof e.message==='object')return {value:{err:e.message}};// A failed transaction can take a moment to be indexed: look it up for up to ~10 s before giving up.
 for(let i=0;i<10;i++){const tx=await connection.getTransaction(signature,{commitment:'confirmed',maxSupportedTransactionVersion:0});if(tx)return {value:{err:tx.meta?.err??null}};await new Promise(r=>setTimeout(r,1000));}
 throw e;}};
const explorer=sig=>`https://explorer.solana.com/tx/${sig}${/devnet/.test(rpc)?'?cluster=devnet':''}`;
// Asks the named parties to co-sign; they apply their own checks, which do not include chain state.
const partySign=async(kind,tx,context,roles)=>{const r=await parties.cosign(kind,tx,context,roles);if(!r.ok)throw new Error('Party refused: '+r.reason);};
// Sends a transaction straight to the chain (no preflight) and records that the chain itself rejects it.
const sendRaw=async(step,build,collect,filter=/signature|owner|frozen|insufficient|already in use|failed|Error/i)=>{
 const bh=await connection.getLatestBlockhash('confirmed');const tx=await build(bh.blockhash);tx.partialSign(identities.desk);await collect(tx);
 const sig=await connection.sendRawTransaction(tx.serialize(),{skipPreflight:true});const out=await confirm(sig,bh);
 const t=await connection.getTransaction(sig,{commitment:'confirmed',maxSupportedTransactionVersion:0});
 const entry={step,rejectedOnChain:!!out.value.err,error:out.value.err,signers:tx.signatures.map(s=>s.publicKey.toBase58()),logs:t?.meta?.logMessages?.filter(l=>filter.test(l)),signature:sig,explorer:explorer(sig)};
 report.steps.push(entry);if(!out.value.err)throw new Error(step+' was NOT rejected on-chain.');return entry;};
try{
 const first=await registry.register({claimId,receiptHash:receipt.receiptHash,termsHash,receipt});
 report.steps.push({step:'register',ok:first.ok,signature:first.signature,explorer:first.signature&&explorer(first.signature),inspection:first.inspection,error:first.ok?undefined:first.message});
 if(!first.ok)throw new Error(first.message);

 // Second registration: both parties co-sign it (their checks pass; they do not read chain state), and Solana refuses it.
 const mintLen=getMintLen(MINT_EXTENSIONS);
 const rent={registry:await connection.getMinimumBalanceForRentExemption(0),mint:await connection.getMinimumBalanceForRentExemption(mintLen),authority:await connection.getMinimumBalanceForRentExemption(355)};
 const regBuild=async blockhash=>(await buildRegistrationTransaction({desk:identities.desk,purchaser:identities.purchaser,claimId,receiptHash:receipt.receiptHash,termsHash,blockhash,cosigners:keys,rent})).tx;
 await sendRaw('second-registration',regBuild,t=>partySign('register',t,{receipt,ns:''}),/already in use|failed|Error/i);

 // Cross-desk attempt: a second, throwaway desk key tries to register the same claim. The buyer's and surveyor's signers
 // refuse it (other-desk), so it can never be signed. To show Solana would refuse it anyway, the runtime executes the
 // unsigned transaction with simulateTransaction (signature checks off; nothing is sent): instruction 0 collides with
 // the slot the buyer's key already owns for this claim. The second desk is funded only so the fee payer exists, and
 // its balance is returned afterwards.
 {
  const deskB=Keypair.generate();
  const fund=async(from,to,lamports)=>{const bh=await connection.getLatestBlockhash('confirmed');const t=new Transaction({feePayer:from.publicKey,recentBlockhash:bh.blockhash}).add(SystemProgram.transfer({fromPubkey:from.publicKey,toPubkey:to,lamports}));t.sign(from);const sig=await connection.sendRawTransaction(t.serialize());await confirm(sig,bh);return sig;};
  const fundSig=await fund(identities.desk,deskB.publicKey,3_000_000);
  const bh=await connection.getLatestBlockhash('confirmed');
  const {tx:txB,addresses:addrB}=await buildRegistrationTransaction({desk:deskB,purchaser:identities.purchaser,claimId,receiptHash:receipt.receiptHash,termsHash,blockhash:bh.blockhash,cosigners:keys,rent});
  txB.partialSign(deskB);
  const refusal=await parties.cosign('register',txB,{receipt,ns:''});
  const sim=await connection.simulateTransaction(new VersionedTransaction(txB.compileMessage()),{sigVerify:false,replaceRecentBlockhash:true,commitment:'confirmed'});
  const ret=await fund(deskB,identities.desk.publicKey,(await connection.getBalance(deskB.publicKey,'confirmed'))-5000);
  const entry={step:'second-desk-registration',secondDesk:deskB.publicKey.toBase58(),sameSlot:addrB.registry.toBase58(),cosignerAnswer:refusal.ok?'signed':`${refusal.role} refused: ${refusal.code}`,
   simulated:true,rejectedByRuntime:!!sim.value.err,error:sim.value.err,logs:sim.value.logs?.filter(l=>/already in use|failed|Error/i.test(l)),fundSignature:fundSig,returnSignature:ret};
  report.steps.push(entry);
  if(refusal.ok)throw new Error('A co-signer signed a second desk\'s registration.');
  if(!sim.value.err)throw new Error('The runtime accepted a second desk\'s registration.');
 }
 const after=await registry.inspect(claimId);
 report.steps.push({step:'state-after-second-attempt',stillExactlyOneToken:after.valid,inspection:after});

 const authority=await registry.authority(claimId);
 const mintKey=new PublicKey(after.addresses.mint),holderKey=new PublicKey(after.addresses.holderAccount);
 report.authority={address:authority.toBase58(),threshold:'2-of-2',perClaim:true,buyer:keys.buyer.toBase58(),surveyor:keys.surveyor.toBase58(),buyerIsPacketSigner:solanaKeyFromPem(trust.buyer).equals(keys.buyer),surveyorIsPacketSigner:solanaKeyFromPem(trust.surveyor).equals(keys.surveyor),authorityMode:after.authorityMode};
 report.memo={text:first.memo,decoded:receiptHashFromMemo(first.memo),matchesReceipt:receiptHashFromMemo(first.memo)?.receiptHash===receipt.receiptHash};
 if(after.authorityMode!=='cosigned')throw new Error('New registration is not co-signer controlled.');
 const life=(action,blockhash,signers=[keys.buyer,keys.surveyor])=>buildLifecycleTransaction(action,{desk:identities.desk,mint:mintKey,holderAccount:holderKey,blockhash,authority,signers,claimId});
 // Desk alone: the old desk-as-authority freeze. Only the desk signs.
 const deskAlone=await sendRaw('desk-alone-freeze',bh=>buildLifecycleTransaction('freeze',{desk:identities.desk,mint:mintKey,holderAccount:holderKey,blockhash:bh}),async()=>{});
 // Buyer alone: a freeze naming only the buyer as multisig signer; only the buyer's signer is asked, and it signs.
 const buyerAlone=await sendRaw('buyer-alone-freeze',bh=>life('freeze',bh,[keys.buyer]),t=>partySign('lifecycle',t,{receipt,action:'freeze',ns:''},['buyer']));
 const frozen=await registry.act('freeze',claimId,{receipt});
 report.steps.push({step:'freeze-defect-hold',ok:frozen.ok,signature:frozen.signature,explorer:frozen.signature&&explorer(frozen.signature),frozen:frozen.inspection?.frozen,error:frozen.ok?undefined:frozen.message});
 const blockedRelease=await registry.act('release',claimId,{receipt});
 // Burn co-signed by both parties and sent straight to the chain while frozen: the refusal is Token-2022's.
 const whileFrozen=await sendRaw('redeem-while-frozen',bh=>life('release',bh),t=>partySign('lifecycle',t,{receipt,action:'release',ns:''}),/frozen|failed|Error/i);
 whileFrozen.deskRefusedFirst=!blockedRelease.ok;whileFrozen.deskReason=blockedRelease.message;
 const thawed=await registry.act('thaw',claimId,{receipt});
 report.steps.push({step:'thaw-defect-rejected',ok:thawed.ok,signature:thawed.signature,explorer:thawed.signature&&explorer(thawed.signature),frozen:thawed.inspection?.frozen,error:thawed.ok?undefined:thawed.message});
 const released=await registry.act('release',claimId,{receipt});
 report.steps.push({step:'redeem-burn-at-release',ok:released.ok,signature:released.signature,explorer:released.signature&&explorer(released.signature),released:released.inspection?.released,valid:released.inspection?.valid,error:released.ok?undefined:released.message});
 // Second burn, co-signed and sent straight to the chain: supply is 0, so Token-2022 must reject it.
 const burn2=await sendRaw('second-redeem',bh=>life('release',bh),t=>partySign('lifecycle',t,{receipt,action:'release',ns:''}),/insufficient|failed|Error/i);
 report.pass=deskAlone.rejectedOnChain&&buyerAlone.rejectedOnChain&&first.ok&&after.valid&&frozen.ok&&frozen.inspection?.frozen===true&&!blockedRelease.ok&&whileFrozen.rejectedOnChain&&thawed.ok&&thawed.inspection?.frozen===false&&released.ok&&released.inspection?.released===true&&burn2.rejectedOnChain;
}catch(error){report.pass=false;report.error=(typeof error?.message==='string'?error.message:JSON.stringify(error?.message??error))+(error?.logs?' | '+error.logs.join(' '):'')+(error?.stack?' @ '+String(error.stack).split(String.fromCharCode(10)).slice(0,3).join(' '):'');process.exitCode=1;}
finally{parties.stop();}
await mkdir('test-results/evidence',{recursive:true});
const cluster=report.status.cluster;
await writeFile(`test-results/evidence/solana-registry-${cluster}.json`,JSON.stringify(report,null,2));
console.log(JSON.stringify({pass:report.pass,claimId,cluster,steps:report.steps.map(s=>({step:s.step,ok:s.ok??s.rejectedOnChain??s.stillExactlyOneToken,explorer:s.explorer})),error:report.error},null,2));
