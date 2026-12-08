import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Keypair,SystemProgram,PublicKey} from '@solana/web3.js';
import {TOKEN_2022_PROGRAM_ID,ASSOCIATED_TOKEN_PROGRAM_ID,MintLayout,AccountLayout,ExtensionType,getMintLen,AccountState,MultisigLayout,MULTISIG_SIZE} from '@solana/spl-token';
import {Transaction} from '@solana/web3.js';
import {buildLifecycleTransaction,buildRegistrationTransaction,checkAuthorityAccount,authorityAddress,solanaSignerFromEd25519,solanaKeyFromPem,receiptHashFromMemo,claimAddresses,inspectRegistration,registryMemo,createChainRegistry,MEMO_PROGRAM_ID} from '../server/chain-registry.mjs';

const desk=Keypair.generate(),purchaser=Keypair.generate().publicKey;
import {generateKeyPairSync} from 'node:crypto';
// Co-signers are the packet signer keys (Ed25519) in Solana form.
const packetKeys={buyer:generateKeyPairSync('ed25519'),surveyor:generateKeyPairSync('ed25519')};
const cosigners={buyer:solanaSignerFromEd25519(packetKeys.buyer.privateKey),surveyor:solanaSignerFromEd25519(packetKeys.surveyor.privateKey)};
const authority=await authorityAddress(desk.publicKey,'MRO-HB-2026-041');
const claim={claimId:'MRO-HB-2026-041',receiptHash:'a'.repeat(64),termsHash:'b'.repeat(64)};
const blockhash='11111111111111111111111111111111';
const rent={registry:890880,mint:2074080,authority:2500000};

test('registration is one atomic transaction that needs the desk, buyer and surveyor, under the packet size limit',async()=>{
 for(const ns of ['','ab12']){
  const {tx,addresses}=await buildRegistrationTransaction({desk,purchaser,...claim,blockhash,rent,cosigners,ns});
  const programs=tx.instructions.map(i=>i.programId.toBase58());
  assert.deepEqual(programs,[SystemProgram.programId,SystemProgram.programId,TOKEN_2022_PROGRAM_ID,SystemProgram.programId,TOKEN_2022_PROGRAM_ID,TOKEN_2022_PROGRAM_ID,TOKEN_2022_PROGRAM_ID,ASSOCIATED_TOKEN_PROGRAM_ID,TOKEN_2022_PROGRAM_ID,TOKEN_2022_PROGRAM_ID,MEMO_PROGRAM_ID].map(p=>p.toBase58()));
  const deskOnly=Transaction.from(tx.serialize({requireAllSignatures:false,verifySignatures:false}));deskOnly.partialSign(desk);
  assert.throws(()=>deskOnly.serialize(),/Missing signature/,'the desk alone cannot register');
  tx.sign(desk,cosigners.buyer,cosigners.surveyor);
  assert.equal(tx.signatures.length,3);
  assert.ok(tx.serialize().length<=1232,`size ${tx.serialize().length}`);
  assert.equal(tx.instructions.at(-1).data.toString(),registryMemo(claim));
  assert.deepEqual(tx.instructions.at(-1).keys.map(k=>k.pubkey.toBase58()),[desk.publicKey,cosigners.buyer.publicKey,cosigners.surveyor.publicKey].map(k=>k.toBase58()));
  assert.ok(addresses.registry instanceof PublicKey);
 }
 await assert.rejects(buildRegistrationTransaction({desk,purchaser,...claim,blockhash,rent}),/co-signers/);
});

test('the HW3 memo anchors the receipt hash losslessly and rejects malformed input',()=>{
 const memo=registryMemo({...claim,receiptHash:'0f'.repeat(32)});
 assert.match(memo,/^HW3|MRO-HB-2026-041|[A-Za-z0-9_-]{43}$/);
 assert.deepEqual(receiptHashFromMemo(memo),{claimId:claim.claimId,receiptHash:'0f'.repeat(32)});
 assert.equal(receiptHashFromMemo('HW2|x'),null);
});

test('claim addresses are deterministic per claim and differ between claims',async()=>{
 const a=await claimAddresses(desk.publicKey,purchaser,'MRO-HB-2026-041');
 const b=await claimAddresses(desk.publicKey,purchaser,'MRO-HB-2026-041');
 const c=await claimAddresses(desk.publicKey,purchaser,'MRO-HB-2026-042');
 assert.equal(a.registry.toBase58(),b.registry.toBase58());
 assert.notEqual(a.registry.toBase58(),c.registry.toBase58());
 assert.notEqual(a.mint.toBase58(),c.mint.toBase58());
});

test('malformed claim ids and hashes cannot build a memo',()=>{
 assert.throws(()=>registryMemo({...claim,claimId:'X'}));
 assert.throws(()=>registryMemo({...claim,receiptHash:'zz'}));
});

// Builds account data byte-for-byte in Token-2022 layout so the checker is exercised against realistic state.
function mintAccount({supply=1n,mintAuthority=null,freezeAuthority=desk.publicKey,nonTransferable=true,decimals=0}={}){
 const len=nonTransferable?getMintLen([ExtensionType.NonTransferable]):82;
 const data=Buffer.alloc(len);
 MintLayout.encode({mintAuthorityOption:mintAuthority?1:0,mintAuthority:mintAuthority??PublicKey.default,supply,decimals,isInitialized:true,freezeAuthorityOption:freezeAuthority?1:0,freezeAuthority:freezeAuthority??PublicKey.default},data);
 if(nonTransferable){data[165]=1;data.writeUInt16LE(ExtensionType.NonTransferable,166);data.writeUInt16LE(0,168);}
 return {data,owner:TOKEN_2022_PROGRAM_ID,lamports:1,executable:false};
}
function holderAccount(mint,{amount=1n,owner=purchaser,state=AccountState.Initialized}={}){
 const data=Buffer.alloc(165);
 AccountLayout.encode({mint,owner,amount,delegateOption:0,delegate:PublicKey.default,state,isNativeOption:0,isNative:0n,delegatedAmount:0n,closeAuthorityOption:0,closeAuthority:PublicKey.default},data);
 return {data,owner:TOKEN_2022_PROGRAM_ID,lamports:1,executable:false};
}
const registryAccount={data:Buffer.alloc(0),owner:SystemProgram.programId,lamports:890880,executable:false};
const fakeConnection=accounts=>({getMultipleAccountsInfo:async()=>accounts});

test('checker accepts exactly one non-transferable, fixed-supply claim token held by the purchaser',async()=>{
 const {mint}=await claimAddresses(desk.publicKey,purchaser,claim.claimId);
 const r=await inspectRegistration(fakeConnection([registryAccount,mintAccount(),holderAccount(mint)]),{desk,purchaser,claimId:claim.claimId});
 assert.deepEqual(r.issues,[]);assert.equal(r.valid,true);assert.equal(r.frozen,false);
});

test('checker rejects transferable, divisible, re-mintable, over-supplied or missing state',async()=>{
 const {mint}=await claimAddresses(desk.publicKey,purchaser,claim.claimId);
 const inspect=accounts=>inspectRegistration(fakeConnection(accounts),{desk,purchaser,claimId:claim.claimId});
 assert.match((await inspect([registryAccount,mintAccount({nonTransferable:false}),holderAccount(mint)])).issues.join(),/transferable/);
 assert.match((await inspect([registryAccount,mintAccount({supply:2n}),holderAccount(mint)])).issues.join(),/exactly 1/);
 assert.match((await inspect([registryAccount,mintAccount({mintAuthority:desk.publicKey}),holderAccount(mint)])).issues.join(),/Mint authority/);
 assert.match((await inspect([registryAccount,mintAccount({decimals:2}),holderAccount(mint)])).issues.join(),/divisible/);
 assert.match((await inspect([registryAccount,mintAccount({freezeAuthority:Keypair.generate().publicKey}),holderAccount(mint)])).issues.join(),/Freeze authority/);
 assert.match((await inspect([registryAccount,mintAccount(),holderAccount(mint,{owner:Keypair.generate().publicKey})])).issues.join(),/owner mismatch/);
 assert.match((await inspect([null,null,null])).issues.join(),/Registry slot not found/);
});

test('a frozen claim token is reported as frozen (defect hold)',async()=>{
 const {mint}=await claimAddresses(desk.publicKey,purchaser,claim.claimId);
 const r=await inspectRegistration(fakeConnection([registryAccount,mintAccount(),holderAccount(mint,{state:AccountState.Frozen})]),{desk,purchaser,claimId:claim.claimId});
 assert.equal(r.frozen,true);assert.equal(r.valid,true);
});

test('register refuses an already-registered claim before sending anything',async()=>{
 const {mint}=await claimAddresses(desk.publicKey,purchaser,claim.claimId);let sent=0;
 const connection={...fakeConnection([registryAccount,mintAccount(),holderAccount(mint)]),sendRawTransaction:async()=>{sent++;return 'x';}};
 const reg=createChainRegistry({rpc:'http://127.0.0.1:8899',identities:{desk,purchaser,cosigners},connection});
 const r=await reg.register(claim);
 assert.equal(r.ok,false);assert.equal(r.code,'already-registered');assert.equal(sent,0);
});

test('an unfunded desk gets a clear funding message and no success claim',async()=>{
 const connection={...fakeConnection([null,null,null]),getMinimumBalanceForRentExemption:async()=>890880,getLatestBlockhash:async()=>({blockhash,lastValidBlockHeight:10}),sendRawTransaction:async()=>{throw new Error('Attempt to debit an account but found no record of a prior credit.');}};
 const r=await createChainRegistry({rpc:'http://127.0.0.1:8899',identities:{desk,purchaser,cosigners},connection}).register(claim);
 assert.equal(r.ok,false);assert.equal(r.code,'unfunded');
});

test('mainnet RPC endpoints are refused',()=>{
 assert.throws(()=>createChainRegistry({rpc:'https://api.mainnet-beta.solana.com',identities:{desk,purchaser,cosigners},connection:{}}),/Mainnet/);
});

test('a ledger namespace gives fresh slots per ledger while staying deterministic within it',async()=>{
 const a=await claimAddresses(desk.publicKey,purchaser,claim.claimId,'ab12');
 const b=await claimAddresses(desk.publicKey,purchaser,claim.claimId,'ab12');
 const c=await claimAddresses(desk.publicKey,purchaser,claim.claimId,'cd34');
 assert.equal(a.registry.toBase58(),b.registry.toBase58());
 assert.notEqual(a.registry.toBase58(),c.registry.toBase58());
 await assert.rejects(claimAddresses(desk.publicKey,purchaser,claim.claimId,'../x'));
});

test('a registry address occupied by a third party is reported as squatted and nothing is sent',async()=>{
 let sent=0;const squat={data:Buffer.alloc(0),owner:SystemProgram.programId,lamports:5000,executable:false};
 const connection={getMultipleAccountsInfo:async()=>[squat,null,null],sendRawTransaction:async()=>{sent++;return 'x';}};
 const r=await createChainRegistry({rpc:'http://127.0.0.1:8899',identities:{desk,purchaser,cosigners},connection}).register(claim);
 assert.equal(r.code,'slot-squatted');assert.equal(sent,0);
});

test('legacy desk-keyed lifecycle transactions (old tokens, now reported invalid) carry one token instruction and only the desk signature',async()=>{
 const {mint,holderAccount}=await claimAddresses(desk.publicKey,purchaser,claim.claimId);
 for(const a of ['freeze','thaw','release']){const tx=buildLifecycleTransaction(a,{desk,mint,holderAccount,blockhash});assert.equal(tx.instructions.length,1);assert.ok(tx.instructions[0].programId.equals(TOKEN_2022_PROGRAM_ID));tx.sign(desk);assert.equal(tx.signatures.length,1);}
 assert.throws(()=>buildLifecycleTransaction('transfer',{desk,mint,holderAccount,blockhash}));
});

test('a burned claim reads as released and valid; a frozen claim cannot be redeemed or re-frozen',async()=>{
 const {mint}=await claimAddresses(desk.publicKey,purchaser,claim.claimId);
 const r=await inspectRegistration(fakeConnection([registryAccount,mintAccount({supply:0n}),holderAccount(mint,{amount:0n})]),{desk,purchaser,claimId:claim.claimId});
 assert.equal(r.released,true);assert.equal(r.valid,true);
 let sent=0;const frozenState=[registryAccount,mintAccount(),holderAccount(mint,{state:AccountState.Frozen})];
 const reg=createChainRegistry({rpc:'http://127.0.0.1:8899',identities:{desk,purchaser,cosigners},connection:{...fakeConnection(frozenState),sendRawTransaction:async()=>{sent++;return 'x';}}});
 assert.equal((await reg.release(claim.claimId)).code,'state');
 assert.equal((await reg.freeze(claim.claimId)).code,'state');
 const live=createChainRegistry({rpc:'http://127.0.0.1:8899',identities:{desk,purchaser,cosigners},connection:{...fakeConnection([registryAccount,mintAccount(),holderAccount(mint)]),sendRawTransaction:async()=>{sent++;return 'x';}}});
 assert.equal((await live.thaw(claim.claimId)).code,'state');
 assert.equal((await live.release(claim.claimId)).code,'state','no permanent delegate -> not redeemable');
 assert.equal(sent,0);
});

// ---- Co-signer authority (Token-2022 2-of-2 multisig: buyer + surveyor) ----
function multisigAccount({m=2,signers=[cosigners.buyer.publicKey,cosigners.surveyor.publicKey],owner=TOKEN_2022_PROGRAM_ID}={}){
 const data=Buffer.alloc(MULTISIG_SIZE);const fields={m,n:signers.length,isInitialized:true};
 for(let i=1;i<=11;i++)fields[`signer${i}`]=signers[i-1]??PublicKey.default;
 MultisigLayout.encode(fields,data);return {data,owner,lamports:1,executable:false};
}
function cosignedMint({supply=1n,freezeAuthority=authority,delegate=authority}={}){
 const len=getMintLen([ExtensionType.NonTransferable,ExtensionType.PermanentDelegate]);const data=Buffer.alloc(len);
 MintLayout.encode({mintAuthorityOption:0,mintAuthority:PublicKey.default,supply,decimals:0,isInitialized:true,freezeAuthorityOption:1,freezeAuthority},data);
 data[165]=1;data.writeUInt16LE(ExtensionType.NonTransferable,166);data.writeUInt16LE(0,168);
 data.writeUInt16LE(ExtensionType.PermanentDelegate,170);data.writeUInt16LE(32,172);delegate.toBuffer().copy(data,174);
 return {data,owner:TOKEN_2022_PROGRAM_ID,lamports:1,executable:false};
}

test('each claim gets its own 2-of-2 multisig whose members are exactly the packet signer keys',async()=>{
 for(const r of ['buyer','surveyor'])assert.ok(solanaKeyFromPem(packetKeys[r].publicKey.export({type:'spki',format:'pem'})).equals(cosigners[r].publicKey),r+' on-chain key = packet key');
 const {tx,addresses}=await buildRegistrationTransaction({desk,purchaser,...claim,blockhash,rent,cosigners});
 assert.ok(addresses.authority.equals(authority));
 const init=tx.instructions[2];assert.deepEqual([...init.data],[19,2],'InitializeMultisig2, m = 2');
 assert.ok(init.keys[0].pubkey.equals(authority));
 assert.deepEqual(init.keys.slice(1).map(k=>k.pubkey.toBase58()),[cosigners.buyer.publicKey,cosigners.surveyor.publicKey].map(k=>k.toBase58()));
 assert.ok(!(await authorityAddress(desk.publicKey,'MRO-HB-2026-042')).equals(authority),'different claims get different authorities');
 assert.equal(checkAuthorityAccount(authority,multisigAccount(),cosigners),null);
 assert.match(checkAuthorityAccount(authority,multisigAccount({m:1}),cosigners),/2-of-2/);
 assert.match(checkAuthorityAccount(authority,multisigAccount({signers:[cosigners.buyer.publicKey,desk.publicKey]}),cosigners),/2-of-2/);
 assert.match(checkAuthorityAccount(authority,multisigAccount({signers:[cosigners.buyer.publicKey,cosigners.surveyor.publicKey,desk.publicKey]}),cosigners),/2-of-2/);
 assert.match(checkAuthorityAccount(authority,{...multisigAccount(),owner:SystemProgram.programId},cosigners),/owner/);
 assert.match(checkAuthorityAccount(authority,null,cosigners),/not found/);
});

test('a new claim token names the co-signers, never the desk, as freeze authority and permanent delegate',async()=>{
 const {tx}=await buildRegistrationTransaction({desk,purchaser,...claim,blockhash,rent,cosigners});
 const delegateIx=tx.instructions[5],initMintIx=tx.instructions[6];
 assert.ok(delegateIx.data.includes(authority.toBuffer()),'permanent delegate is the multisig');
 assert.ok(initMintIx.data.subarray(34).includes(authority.toBuffer()),'freeze authority is the multisig');
 assert.ok(!delegateIx.data.includes(desk.publicKey.toBuffer()));
});

test('checker reads a co-signed claim as valid and rejects a desk-keyed one; a desk-controlled burn on a co-signed claim is flagged',async()=>{
 const {mint}=await claimAddresses(desk.publicKey,purchaser,claim.claimId);
 const inspect=accounts=>inspectRegistration(fakeConnection(accounts),{desk,purchaser,claimId:claim.claimId,authority,cosigners});
 const ok=await inspect([registryAccount,cosignedMint(),holderAccount(mint),multisigAccount()]);
 assert.deepEqual(ok.issues,[]);assert.equal(ok.authorityMode,'cosigned');assert.equal(ok.redeemable,true);assert.equal(ok.addresses.authority,authority.toBase58());
 const legacy=await inspect([registryAccount,mintAccount(),holderAccount(mint),multisigAccount()]);
 assert.equal(legacy.authorityMode,'desk');assert.equal(legacy.valid,false,'a desk-only token is rejected once co-signers are expected');assert.match(legacy.issues.join(),/Desk alone/);
 assert.match((await inspect([registryAccount,cosignedMint({delegate:desk.publicKey}),holderAccount(mint),multisigAccount()])).issues.join(),/co-signers/);
 assert.match((await inspect([registryAccount,cosignedMint(),holderAccount(mint),multisigAccount({m:1})])).issues.join(),/2-of-2/);
});

test('co-signed freeze, thaw and burn need the buyer and surveyor signatures; the desk alone cannot produce a valid transaction',async()=>{
 const {mint,holderAccount:holder}=await claimAddresses(desk.publicKey,purchaser,claim.claimId);
 const signers=[cosigners.buyer,cosigners.surveyor];
 for(const a of ['freeze','thaw','release']){
  const tx=buildLifecycleTransaction(a,{desk,mint,holderAccount:holder,blockhash,authority,signers,claimId:claim.claimId});
  assert.equal(tx.instructions[1].programId.toBase58(),MEMO_PROGRAM_ID.toBase58());assert.equal(tx.instructions[1].data.toString(),`HW2|${a}|${claim.claimId}`);
  const required=tx.compileMessage().accountKeys.slice(0,tx.compileMessage().header.numRequiredSignatures).map(k=>k.toBase58()).sort();
  assert.deepEqual(required,[desk.publicKey,cosigners.buyer.publicKey,cosigners.surveyor.publicKey].map(k=>k.toBase58()).sort());
  const deskOnly=Transaction.from(tx.serialize({requireAllSignatures:false,verifySignatures:false}));deskOnly.partialSign(desk);
  assert.throws(()=>deskOnly.serialize(),/Missing signature/);
  tx.sign(desk,...signers);assert.ok(tx.verifySignatures());
 }
});

test('the registry co-signs lifecycle actions on co-signed claims with the buyer and surveyor keys',async()=>{
 const {mint}=await claimAddresses(desk.publicKey,purchaser,claim.claimId);let sent;
 const connection={...fakeConnection([registryAccount,cosignedMint(),holderAccount(mint),multisigAccount()]),getLatestBlockhash:async()=>({blockhash,lastValidBlockHeight:10}),sendRawTransaction:async raw=>{sent=Transaction.from(raw);return 'sig';},confirmTransaction:async()=>({value:{err:null}})};
 const r=await createChainRegistry({rpc:'http://127.0.0.1:8899',identities:{desk,purchaser,cosigners},connection}).freeze(claim.claimId);
 assert.equal(r.ok,true);assert.deepEqual(r.signers,['buyer','surveyor']);
 assert.ok(sent.verifySignatures());
 const signed=sent.signatures.map(s=>s.publicKey.toBase58()).sort();
 assert.deepEqual(signed,[desk.publicKey,cosigners.buyer.publicKey,cosigners.surveyor.publicKey].map(k=>k.toBase58()).sort());
});

test('a pre-occupied co-signer authority address blocks registration and nothing is minted',async()=>{
 let sent=0;const squat={data:Buffer.alloc(0),owner:SystemProgram.programId,lamports:5000,executable:false};
 const connection={getMultipleAccountsInfo:async keys=>keys.length===1?[squat]:[null,null,null,null],sendRawTransaction:async()=>{sent++;return 'x';}};
 const r=await createChainRegistry({rpc:'http://127.0.0.1:8899',identities:{desk,purchaser,cosigners},connection}).register(claim);
 assert.equal(r.code,'authority-invalid');assert.equal(sent,0);
});

test('a Token-2022 "insufficient funds" during a lifecycle action reads as already redeemed, not as an unfunded desk',async()=>{
 const {mint}=await claimAddresses(desk.publicKey,purchaser,claim.claimId);
 const make=err=>createChainRegistry({rpc:'http://127.0.0.1:8899',identities:{desk,purchaser,cosigners},connection:{...fakeConnection([registryAccount,cosignedMint(),holderAccount(mint),multisigAccount()]),getLatestBlockhash:async()=>({blockhash,lastValidBlockHeight:10}),sendRawTransaction:async()=>{throw new Error(err);}}});
 assert.equal((await make('Simulation failed: custom program error: 0x1').freeze(claim.claimId)).code,'state');
 assert.equal((await make('Transfer: insufficient lamports 0, need 5000').freeze(claim.claimId)).code,'unfunded');
 assert.equal((await make('Attempt to debit an account but found no record of a prior credit.').freeze(claim.claimId)).code,'unfunded');
});

test('the assign-once slot is derived from the buyer key, so a second registration collides on-chain whichever desk sends it',async()=>{
 const rent={registry:1,mint:1,authority:1},blockhash='11111111111111111111111111111111';
 const deskB=Keypair.generate();
 const a=await buildRegistrationTransaction({desk,purchaser,...claim,blockhash,rent,cosigners});
 const b=await buildRegistrationTransaction({desk:deskB,purchaser:Keypair.generate().publicKey,...claim,blockhash,rent,cosigners});
 assert.equal(a.addresses.registry.toBase58(),b.addresses.registry.toBase58(),'same slot from two different desk keys');
 assert.notEqual(a.addresses.mint.toBase58(),b.addresses.mint.toBase58());
 const slot=a.tx.instructions[0];
 assert.ok(slot.programId.equals(SystemProgram.programId));
 const base=slot.keys.find(k=>k.pubkey.equals(cosigners.buyer.publicKey));
 assert.ok(base?.isSigner,'the buyer signs as the base of the slot account');
 assert.equal((await PublicKey.createWithSeed(cosigners.buyer.publicKey,`hw-reg:${claim.claimId}`,SystemProgram.programId)).toBase58(),a.addresses.registry.toBase58());
 // Still fits in one transaction with every signature.
 a.tx.sign(desk,cosigners.buyer,cosigners.surveyor);assert.ok(a.tx.serialize().length<=1232);
});
