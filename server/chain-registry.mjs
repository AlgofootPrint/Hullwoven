// On-chain claim registry built only from Solana's existing programs (System, Token-2022, ATA, Memo).
// One atomic transaction per assigned claim:
//   1. createAccountWithSeed(base=buyer, "hw-reg:<claimId>"), desk pays -> fails if the claim was ever registered,
//      by any desk, for this buyer key (assign-once; the slot address does not depend on the desk key)
//   2. createAccountWithSeed(desk, "hw-mint:<claimId>") -> Token-2022 mint with the NonTransferable extension
//   3. mint exactly 1 claim token to the purchaser's associated token account, then remove mint authority
//   4. memo "HW3|<claimId>|<receiptHash, base64url>" signed by the desk, the buyer and the surveyor
// Freeze authority and permanent delegate are a Token-2022 2-of-2 multisig created for THIS claim inside the
// registration transaction. Its members are the Solana forms of the very Ed25519 keys that signed the claim's packet as
// buyer and surveyor, and both must also sign the registration itself (memo), so the desk cannot issue a claim token alone.
// After registration the desk holds no power over the claim token:
// freezing (defect upheld), thawing (defect rejected) and burning (redeemed at warranty end) all need both co-signatures,
// and Token-2022 itself rejects anything less. Claims registered before this change used the desk key alone ("legacy").
// Lifecycle: registered -> frozen (defect upheld) -> thawed (defect rejected) -> released (burned at warranty end).
import {Connection,Keypair,PublicKey,SystemProgram,Transaction,TransactionInstruction,LAMPORTS_PER_SOL} from '@solana/web3.js';
import {TOKEN_2022_PROGRAM_ID,ExtensionType,AuthorityType,getMintLen,createInitializeNonTransferableMintInstruction,createInitializeMint2Instruction,getAssociatedTokenAddressSync,createAssociatedTokenAccountIdempotentInstruction,createMintToInstruction,createSetAuthorityInstruction,createFreezeAccountInstruction,createThawAccountInstruction,createBurnInstruction,createInitializePermanentDelegateInstruction,getPermanentDelegate,unpackMint,unpackAccount,getNonTransferable,createInitializeMultisigInstruction,unpackMultisig,MULTISIG_SIZE} from '@solana/spl-token';
import {readFile,writeFile} from 'node:fs/promises';
import {createPublicKey} from 'node:crypto';
import {existsSync} from 'node:fs';

export const MEMO_PROGRAM_ID=new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
export const DEVNET_RPC='https://api.devnet.solana.com';
const CLAIM_ID=/^MRO-HB-2026-\d{3}$/;
const HASH=/^[a-f0-9]{64}$/;
export const MINT_EXTENSIONS=[ExtensionType.NonTransferable,ExtensionType.PermanentDelegate];

// Optional ledger namespace (4 hex chars) so a demo reset gets fresh slots; claims stay assign-once within a ledger.
const NS=/^[a-f0-9]{4}$/;
const nsPart=ns=>{if(!ns)return '';if(!NS.test(ns))throw new Error('Invalid registry namespace.');return ns+':';};
export const registrySeed=(claimId,ns='')=>`hw-reg:${nsPart(ns)}${claimId}`;
export const mintSeed=(claimId,ns='')=>`hw-mint:${nsPart(ns)}${claimId}`;
export const authoritySeed=(claimId,ns='')=>{if(!CLAIM_ID.test(claimId))throw new Error('Invalid claim id.');return `hw-auth:${nsPart(ns)}${claimId}`;};
export const AUTHORITY_M=2;
export const authorityAddress=(desk,claimId,ns='')=>PublicKey.createWithSeed(desk,authoritySeed(claimId,ns),TOKEN_2022_PROGRAM_ID);
// Ed25519 keys are the same curve on both sides: the key that signed the packet is the key that co-signs on-chain.
export const solanaSignerFromEd25519=privateKey=>Keypair.fromSeed(Buffer.from(privateKey.export({format:'jwk'}).d,'base64url'));
export const solanaKeyFromPem=pem=>new PublicKey(Buffer.from(createPublicKey(pem).export({format:'jwk'}).x,'base64url'));
export const lifecycleMemo=(action,claimId)=>{if(!CLAIM_ID.test(claimId)||!['freeze','thaw','release'].includes(action))throw new Error('Invalid lifecycle memo.');return `HW2|${action}|${claimId}`;};
// HW3 memo: claim id + receipt hash (base64url, 43 chars). The receipt hash already commits to the terms hash, the packet
// and the plan; termsHash is still validated so callers cannot anchor a receipt against unknown terms. Kept short so the
// whole registration (slot, multisig, mint, token, memo with three signers) fits in one 1232-byte transaction.
export const registryMemo=({claimId,receiptHash,termsHash})=>{if(!CLAIM_ID.test(claimId)||!HASH.test(receiptHash)||!HASH.test(termsHash))throw new Error('A valid claim id, receipt hash and terms hash are required.');return `HW3|${claimId}|${Buffer.from(receiptHash,'hex').toString('base64url')}`;};
export const receiptHashFromMemo=memo=>{const m=/^HW3\|(MRO-HB-2026-\d{3})\|([A-Za-z0-9_-]{43})$/.exec(memo);return m?{claimId:m[1],receiptHash:Buffer.from(m[2],'base64url').toString('hex')}:null;};

// slotBase: the key the assign-once slot is derived from. Registrations use the buyer's key (a required signer), so the
// slot address is the same whichever desk key registers: Solana itself refuses a second registration of the claim from
// any desk. Without slotBase the slot is derived from the desk key (how registrations before this change were made).
export async function claimAddresses(desk,purchaser,claimId,ns='',slotBase){
 if(!CLAIM_ID.test(claimId))throw new Error('Invalid claim id.');
 const registry=await PublicKey.createWithSeed(slotBase??desk,registrySeed(claimId,ns),SystemProgram.programId);
 const mint=await PublicKey.createWithSeed(desk,mintSeed(claimId,ns),TOKEN_2022_PROGRAM_ID);
 const holderAccount=getAssociatedTokenAddressSync(mint,purchaser,false,TOKEN_2022_PROGRAM_ID);
 return {registry,mint,holderAccount};
}

// Loads (or creates once) the demo desk authority and demo purchaser. Stored under gitignored data/.
// Desk key (fee payer, seed base) and demo purchaser. Co-signers are not stored here: they are the packet signer keys.
export async function loadChainIdentities(file){
 if(existsSync(file)){const j=JSON.parse(await readFile(file,'utf8'));return {desk:Keypair.fromSecretKey(Uint8Array.from(j.desk)),purchaser:new PublicKey(j.purchaser)};}
 const desk=Keypair.generate(),purchaser=Keypair.generate().publicKey;
 await writeFile(file,JSON.stringify({note:'Demo-only Solana desk key for fictitious claims. Never fund with real assets.',desk:[...desk.secretKey],purchaser:purchaser.toBase58()}),{mode:0o600});
 return {desk,purchaser};
}

// Checks a fetched account is exactly the expected 2-of-2 buyer+surveyor Token-2022 multisig.
export function checkAuthorityAccount(address,info,cosigners){
 if(!info)return 'Co-signer authority account not found';
 if(!info.owner.equals(TOKEN_2022_PROGRAM_ID))return 'Co-signer authority has an unexpected owner';
 try{const m=unpackMultisig(address,info,TOKEN_2022_PROGRAM_ID);const want=[cosigners.buyer,cosigners.surveyor].map(k=>(k.publicKey??k).toBase58()).sort();const have=[m.signer1,m.signer2,m.signer3,m.signer4,m.signer5,m.signer6,m.signer7,m.signer8,m.signer9,m.signer10,m.signer11].slice(0,m.n).map(k=>k.toBase58()).sort();
  if(!m.isInitialized||m.m!==AUTHORITY_M||m.n!==2||have.join()!==want.join())return 'Co-signer authority is not the 2-of-2 buyer and surveyor multisig';}
 catch{return 'Co-signer authority is not a valid multisig';}
 return null;
}

export async function buildRegistrationTransaction({desk,purchaser,claimId,receiptHash,termsHash,blockhash,rent,ns='',cosigners}){
 const deskKey=desk.publicKey??desk;
 if(!cosigners?.buyer||!cosigners?.surveyor)throw new Error('Buyer and surveyor co-signers are required to register a claim.');
 const members=[cosigners.buyer,cosigners.surveyor].map(k=>k.publicKey??k);
 const authority=await authorityAddress(deskKey,claimId,ns);
 const {registry,mint,holderAccount}=await claimAddresses(deskKey,purchaser,claimId,ns,members[0]);
 const mintLen=getMintLen(MINT_EXTENSIONS);
 const tx=new Transaction({feePayer:deskKey,recentBlockhash:blockhash});
 tx.add(
  // The desk pays; the buyer is the base, so the slot address does not depend on the desk key.
  SystemProgram.createAccountWithSeed({fromPubkey:deskKey,basePubkey:members[0],seed:registrySeed(claimId,ns),newAccountPubkey:registry,lamports:rent.registry,space:0,programId:SystemProgram.programId}),
  SystemProgram.createAccountWithSeed({fromPubkey:deskKey,basePubkey:deskKey,seed:authoritySeed(claimId,ns),newAccountPubkey:authority,lamports:rent.authority,space:MULTISIG_SIZE,programId:TOKEN_2022_PROGRAM_ID}),
  createInitializeMultisig2Instruction(authority,members,AUTHORITY_M),
  SystemProgram.createAccountWithSeed({fromPubkey:deskKey,basePubkey:deskKey,seed:mintSeed(claimId,ns),newAccountPubkey:mint,lamports:rent.mint,space:mintLen,programId:TOKEN_2022_PROGRAM_ID}),
  createInitializeNonTransferableMintInstruction(mint,TOKEN_2022_PROGRAM_ID),
  createInitializePermanentDelegateInstruction(mint,authority,TOKEN_2022_PROGRAM_ID),
  createInitializeMint2Instruction(mint,0,deskKey,authority,TOKEN_2022_PROGRAM_ID),
  createAssociatedTokenAccountIdempotentInstruction(deskKey,holderAccount,purchaser,mint,TOKEN_2022_PROGRAM_ID),
  createMintToInstruction(mint,holderAccount,deskKey,1,[],TOKEN_2022_PROGRAM_ID),
  createSetAuthorityInstruction(mint,deskKey,AuthorityType.MintTokens,null,[],TOKEN_2022_PROGRAM_ID),
  // Memo signed by desk, buyer and surveyor: the memo program fails the whole transaction unless all three signed.
  new TransactionInstruction({programId:MEMO_PROGRAM_ID,keys:[deskKey,...members].map(pubkey=>({pubkey,isSigner:true,isWritable:false})),data:Buffer.from(registryMemo({claimId,receiptHash,termsHash}),'utf8')}),
 );
 return {tx,addresses:{registry,mint,holderAccount,authority},mintLen};
}

// Token-2022 InitializeMultisig2 (instruction 19): like InitializeMultisig but without the rent sysvar, to keep the transaction small.
export function createInitializeMultisig2Instruction(account,signers,m){
 return new TransactionInstruction({programId:TOKEN_2022_PROGRAM_ID,keys:[{pubkey:account,isSigner:false,isWritable:true},...signers.map(pubkey=>({pubkey,isSigner:false,isWritable:false}))],data:Buffer.from([19,m])});
}

// With an authority (multisig), `signers` are its co-signers; the desk only pays the fee. Without one (legacy claims) the desk is the authority.
export function buildLifecycleTransaction(action,{desk,mint,holderAccount,blockhash,authority,signers=[],claimId}){
 const deskKey=desk.publicKey??desk;
 const auth=authority??deskKey,multi=authority?signers:[];
 const ix=action==='freeze'?createFreezeAccountInstruction(holderAccount,mint,auth,multi,TOKEN_2022_PROGRAM_ID)
  :action==='thaw'?createThawAccountInstruction(holderAccount,mint,auth,multi,TOKEN_2022_PROGRAM_ID)
  :action==='release'?createBurnInstruction(holderAccount,mint,auth,1,multi,TOKEN_2022_PROGRAM_ID)
  :null;
 if(!ix)throw new Error('Unknown lifecycle action.');
 const tx=new Transaction({feePayer:deskKey,recentBlockhash:blockhash}).add(ix);
 // The memo program fails the transaction unless every listed key signed, so the record names who approved it.
 if(claimId&&multi.length)tx.add(new TransactionInstruction({programId:MEMO_PROGRAM_ID,keys:multi.map(k=>({pubkey:k.publicKey??k,isSigner:true,isWritable:false})),data:Buffer.from(lifecycleMemo(action,claimId),'utf8')}));
 return tx;
}
export const buildFreezeTransaction=args=>buildLifecycleTransaction('freeze',args);

// Reads chain state and checks every property the receipt relies on. Never trusts the transaction alone.
// `authority` is the desk's expected co-signer multisig. A claim whose authority is the desk itself is legacy (single key).
export async function inspectRegistration(connection,{desk,purchaser,claimId,ns='',authority,cosigners}){
 const deskKey=desk.publicKey??desk;
 const buyerKey=cosigners?.buyer?(cosigners.buyer.publicKey??cosigners.buyer):null;
 const {registry:deskSlot,mint,holderAccount}=await claimAddresses(deskKey,purchaser,claimId,ns);
 const buyerSlot=buyerKey?(await claimAddresses(deskKey,purchaser,claimId,ns,buyerKey)).registry:null;
 const keys=[deskSlot,mint,holderAccount,...(authority?[authority]:[]),...(buyerSlot?[buyerSlot]:[])];
 const infos=await connection.getMultipleAccountsInfo(keys,'confirmed');
 const [deskSlotInfo,mintInfo,holderInfo]=infos,authInfo=authority?infos[3]:null,buyerSlotInfo=buyerSlot?infos[authority?4:3]:null;
 // Current registrations use the buyer-based slot; earlier ones used the desk-based slot. Either one marks the claim taken.
 const regInfo=buyerSlotInfo??deskSlotInfo,registry=buyerSlotInfo?buyerSlot:(deskSlotInfo||!buyerSlot?deskSlot:buyerSlot),slotBase=buyerSlotInfo?'buyer':deskSlotInfo?'desk':null;
 const issues=[];let frozen=false,released=false,redeemable=false,authorityMode=null;
 if(!regInfo)issues.push('Registry slot not found');
 else if(!regInfo.owner.equals(SystemProgram.programId))issues.push('Registry slot has an unexpected owner');
 if(!mintInfo)issues.push('Claim token mint not found');
 else{
  try{
   const m=unpackMint(mint,mintInfo,TOKEN_2022_PROGRAM_ID);
   released=m.supply===0n;
   const delegate=getPermanentDelegate(m)?.delegate;
   if(m.supply!==1n&&!released)issues.push('Claim token supply is not exactly 1');
   if(m.decimals!==0)issues.push('Claim token is divisible');
   if(m.mintAuthority!==null)issues.push('Mint authority still active');
   if(authority&&m.freezeAuthority?.equals(authority)){
    authorityMode='cosigned';
    const bad=cosigners?checkAuthorityAccount(authority,authInfo,cosigners):null;if(bad)issues.push(bad);
    if(delegate&&!delegate.equals(authority))issues.push('Redemption is not controlled by the co-signers');
    redeemable=!!delegate?.equals(authority);
   }else if(m.freezeAuthority?.equals(deskKey)){authorityMode='desk';redeemable=!!delegate?.equals(deskKey);
    // When co-signers are expected, a token the desk controls alone is not acceptable: the desk could have minted it unilaterally.
    if(cosigners)issues.push('Desk alone controls this claim token (not co-signed)');}
   else issues.push('Freeze authority is not the co-signers or the desk');
   if(!getNonTransferable(m))issues.push('Claim token is transferable');
  }catch{issues.push('Mint is not a valid Token-2022 mint');}
 }
 if(!holderInfo)issues.push('Purchaser token account not found');
 else{try{const a=unpackAccount(holderAccount,holderInfo,TOKEN_2022_PROGRAM_ID);if(a.amount!==(released?0n:1n))issues.push(released?'Released token still held':'Purchaser does not hold the claim token');if(!a.owner.equals(purchaser))issues.push('Token account owner mismatch');frozen=a.isFrozen;}catch{issues.push('Purchaser token account is invalid');}}
 return {registered:!!regInfo,valid:issues.length===0,frozen,released,redeemable,authorityMode,slotBase,issues,addresses:{registry:registry.toBase58(),mint:mint.toBase58(),holderAccount:holderAccount.toBase58(),...(authorityMode==='cosigned'?{authority:authority.toBase58()}:{})}};
}

// Maps chain/RPC failures to stable codes. During a lifecycle action, Token-2022 "insufficient funds" (0x1) means the
// claim token is already gone, not that the desk is out of SOL.
function friendly(error,{lifecycle=false}={}){
 const text=String(error?.message||error)+' '+(Array.isArray(error?.logs)?error.logs.join(' '):'');
 if(/insufficient lamports|no record of a prior credit|AccountNotFound/i.test(text))return {code:'unfunded',message:'The desk account has no SOL on this cluster. Fund the desk address, then retry.'};
 if(lifecycle&&/insufficient funds|custom program error: 0x1\b/i.test(text))return {code:'state',reason:'released',message:'The claim token has already been redeemed. Nothing changed.'};
 if(lifecycle&&/custom program error: 0x11\b|frozen/i.test(text))return {code:'state',reason:'frozen',message:'The claim token is frozen. Nothing changed.'};
 if(/already in use/i.test(text)||/custom program error: 0x0\b/.test(text))return {code:'already-registered',message:'The chain refused: this claim is already registered. It cannot be assigned twice.'};
 if(/insufficient|0x1\b/i.test(text))return {code:'unfunded',message:'The desk account has no SOL on this cluster. Fund the desk address, then retry.'};
 return {code:'rpc',message:'The Solana RPC did not complete the request. Nothing was registered; retry safely.'};
}

export function createChainRegistry({rpc=process.env.HW_SOLANA_RPC||DEVNET_RPC,identities,connection,namespace=()=>''}={}){
 const conn=connection||new Connection(rpc,{commitment:'confirmed',disableRetryOnRateLimit:true,fetch:(url,init)=>fetch(url,{...init,signal:AbortSignal.timeout(20000)})});
 const cluster=/127\.0\.0\.1|localhost/.test(rpc)?'localnet':/devnet/.test(rpc)?'devnet':'custom';
 if(/mainnet/i.test(rpc))throw new Error('Mainnet is refused: this registry is demo-only.');
 const {desk,purchaser}=identities;
 // identities.cosigners: the buyer and surveyor packet keys. Either Keypairs (tests, local scripts) or public keys plus a
 // sign(kind, tx, context) callback that asks a separate co-signer process, which checks the transaction before signing.
 const pk=k=>k?.publicKey??k;
 const cosigners=identities.cosigners?{buyer:pk(identities.cosigners.buyer),surveyor:pk(identities.cosigners.surveyor)}:null;
 const cosign=identities.cosigners?.sign??(async(_kind,tx)=>{tx.partialSign(identities.cosigners.buyer,identities.cosigners.surveyor);return {ok:true};});
 const refusedBy=r=>({ok:false,code:'cosigner-refused',reason:/^[a-z-]{2,20}$/.test(r?.code||'')?r.code:'unavailable',party:r?.role,message:`The buyer/surveyor co-signer refused to sign: ${r?.reason||'no reason given'}. Nothing was sent.`});
 const authorityFor=async(claimId,ns)=>authorityAddress(desk.publicKey,claimId,ns);
 const inspect=async(claimId,ns)=>inspectRegistration(conn,{desk,purchaser,claimId,ns,authority:await authorityFor(claimId,ns),cosigners});
 async function status(){
  let lamports=null;try{lamports=await conn.getBalance(desk.publicKey,'confirmed');}catch{}
  return {cluster,rpc:cluster==='custom'?'custom':rpc,desk:desk.publicKey.toBase58(),purchaser:purchaser.toBase58(),cosigners:cosigners?{buyer:cosigners.buyer.toBase58(),surveyor:cosigners.surveyor.toBase58()}:null,threshold:cosigners?`${AUTHORITY_M}-of-2`:null,balanceSol:lamports===null?null:lamports/LAMPORTS_PER_SOL,reachable:lamports!==null};
 }
 async function register({claimId,receiptHash,termsHash,receipt}){
  try{
   const ns=namespace();
   if(!cosigners)return {ok:false,code:'config',message:'Co-signer keys are not configured. Nothing was registered.'};
   const before=await inspect(claimId,ns);
   // A slot that exists without a valid claim token was not created by this desk's registration (e.g. someone sent lamports to the public address first).
   if(before.registered&&before.issues.some(i=>/mint not found|not a valid Token-2022/.test(i)))return {ok:false,code:'slot-squatted',message:'The registry address for this claim was occupied by a third party. Registration is blocked; nothing was issued.',inspection:before};
   if(before.registered)return {ok:false,code:'already-registered',message:friendly({message:'already in use'}).message,inspection:before};
   // The claim's authority address is public and deterministic; if someone pre-funded it, the atomic registration would fail.
   const [authInfo]=await conn.getMultipleAccountsInfo([await authorityFor(claimId,ns)],'confirmed');
   if(authInfo)return {ok:false,code:'authority-invalid',message:'The co-signer authority address for this claim is occupied by a third party. Registration is blocked; nothing was issued.'};
   const mintLen=getMintLen(MINT_EXTENSIONS);
   const [registryRent,mintRent,authorityRent,{blockhash,lastValidBlockHeight}]=await Promise.all([conn.getMinimumBalanceForRentExemption(0),conn.getMinimumBalanceForRentExemption(mintLen),conn.getMinimumBalanceForRentExemption(MULTISIG_SIZE),conn.getLatestBlockhash('confirmed')]);
   const {tx}=await buildRegistrationTransaction({desk,purchaser,claimId,receiptHash,termsHash,blockhash,ns,cosigners,rent:{registry:registryRent,mint:mintRent,authority:authorityRent}});
   tx.partialSign(desk);
   const c=await cosign('register',tx,{receipt,ns});if(!c?.ok)return refusedBy(c);
   if(!tx.verifySignatures())return {ok:false,code:'cosigner-refused',reason:'transaction',message:'Co-signatures did not verify. Nothing was sent.'};
   const signature=await conn.sendRawTransaction(tx.serialize(),{skipPreflight:false,maxRetries:2});
   const confirmation=await conn.confirmTransaction({signature,blockhash,lastValidBlockHeight},'confirmed');
   if(confirmation.value.err)return {ok:false,code:'failed',message:'The registration transaction failed on-chain. Nothing was registered.',signature};
   const inspection=await inspect(claimId,ns);
   return {ok:inspection.valid,signature,cluster,inspection,memo:registryMemo({claimId,receiptHash,termsHash})};
  }catch(error){return {ok:false,...friendly(error)};}
 }
 async function act(action,claimId,{receipt}={}){
  try{
   const ns=namespace();
   const before=await inspect(claimId,ns);
   if(!before.registered)return {ok:false,code:'state',reason:'not-registered',message:'Only an active registered claim can change state.'};
   if(before.released)return {ok:false,code:'state',reason:'released',message:'The claim token has already been redeemed. Nothing changed.'};
   if(action==='freeze'&&before.frozen)return {ok:false,code:'state',reason:'already-frozen',message:'The claim token is already frozen.'};
   if(action==='thaw'&&!before.frozen)return {ok:false,code:'state',reason:'not-frozen',message:'Only a frozen claim token can be released from a defect hold.'};
   if(action==='release'&&before.frozen)return {ok:false,code:'state',reason:'frozen',message:'A claim under defect hold cannot be redeemed. Resolve the defect first.'};
   if(action==='release'&&!before.redeemable)return {ok:false,code:'state',reason:'not-redeemable',message:'This claim token cannot be burned by its authority.'};
   const {mint,holderAccount}=await claimAddresses(desk.publicKey,purchaser,claimId,ns);
   const {blockhash,lastValidBlockHeight}=await conn.getLatestBlockhash('confirmed');
   const cosigned=before.authorityMode==='cosigned';
   if(cosigned&&!cosigners)return {ok:false,code:'config',message:'Co-signer keys are not configured. Nothing changed.'};
   const signers=cosigned?[cosigners.buyer,cosigners.surveyor]:[];
   const tx=buildLifecycleTransaction(action,{desk,mint,holderAccount,blockhash,authority:cosigned?await authorityFor(claimId,ns):undefined,signers,claimId});tx.partialSign(desk);
   if(cosigned){const c=await cosign('lifecycle',tx,{receipt,action,ns});if(!c?.ok)return refusedBy(c);}
   if(!tx.verifySignatures())return {ok:false,code:'cosigner-refused',reason:'transaction',message:'Co-signatures did not verify. Nothing was sent.'};
   const signature=await conn.sendRawTransaction(tx.serialize());
   const confirmation=await conn.confirmTransaction({signature,blockhash,lastValidBlockHeight},'confirmed');
   if(confirmation.value.err)return {ok:false,code:'failed',message:'The transaction failed on-chain. Nothing changed.',signature};
   return {ok:true,signature,signers:cosigned?['buyer','surveyor']:['desk'],inspection:await inspect(claimId,ns)};
  }catch(error){return {ok:false,...friendly(error,{lifecycle:true})};}
 }
 return {status,register,act,freeze:id=>act('freeze',id),thaw:id=>act('thaw',id),release:id=>act('release',id),inspect:claimId=>inspect(claimId,namespace()),authority:claimId=>authorityFor(claimId,namespace()),cluster};
}
