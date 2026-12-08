import {createHash,createPublicKey,createPrivateKey,generateKeyPairSync,sign,verify,timingSafeEqual} from 'node:crypto';

export const canonical=value=>value===null||typeof value!=='object'?JSON.stringify(value):Array.isArray(value)?`[${value.map(canonical).join(',')}]`:`{${Object.keys(value).sort().map(k=>`${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
export const digest=value=>createHash('sha256').update(typeof value==='string'?value:canonical(value)).digest('hex');
// Illustrative terms. A flat purchase discount only: no annualised rate, yield or promised return is modelled.
export const terms=Object.freeze({version:'HW-MRO-1.1',buyerAssignmentRequired:true,advanceBps:9000,serviceFeeBps:100,supplierReserveBps:500,warrantyMonths:12,network:'solana-devnet-demo'});
export const termsHash=digest(terms);
export const asset=Object.freeze({id:'BSN-MRO-014',vessel:'Mirae Star',route:'Busan · domestic service',supplier:'Haejin Marine Works',buyer:'Busan Maritime Yard',workOrder:'WO-BSN-2026-014',scope:'Sea-water pump refurbishment',currency:'KRW',contractWon:186000000,acceptedWon:180000000,holdbackWon:18000000,completedAt:'2026-11-30T09:00:00.000Z',warrantyEndsAt:'2027-11-30T09:00:00.000Z',illustrative:true});
// Demo keys: pass previously exported PKCS#8 PEMs to keep the trust registry stable across restarts.
export function demoKeys(saved){return Object.fromEntries(['supplier','buyer','surveyor'].map(role=>{if(saved?.[role]){const privateKey=createPrivateKey(saved[role]);return [role,{privateKey,publicKey:createPublicKey(privateKey)}];}return [role,generateKeyPairSync('ed25519')];}));}
export const exportDemoKeys=roles=>Object.fromEntries(Object.entries(roles).map(([r,k])=>[r,k.privateKey.export({type:'pkcs8',format:'pem'}).toString()]));
// The four demo packet payloads (A clean, B overclaim, C no buyer consent, D open defect). Pure: no keys involved,
// so each party's signer can rebuild them itself and sign only what it recognises. claimId optionally renames case A.
export function fixturePayloads(now=Date.now(),claimId){
 const base={schema:'hullwoven.mro-claim.v1',claimId:'MRO-HB-2026-041',assetId:asset.id,workOrder:asset.workOrder,scope:asset.scope,contractWon:asset.contractWon,acceptedWon:asset.acceptedWon,holdbackWon:asset.holdbackWon,completedAt:asset.completedAt,warrantyEndsAt:asset.warrantyEndsAt,invoiceDigest:digest('illustrative-redacted-invoice-041'),termsHash,issuedAt:new Date(now).toISOString(),buyerAccepted:true,defectNotice:false};
 return [claimId?{...base,claimId}:base,{...base,claimId:'MRO-HB-2026-042',holdbackWon:base.holdbackWon+1000000},{...base,claimId:'MRO-HB-2026-043',buyerAccepted:false},{...base,claimId:'MRO-HB-2026-044',defectNotice:true}];
}
export const signPayload=(payload,privateKey)=>sign(null,Buffer.from(canonical(payload)),privateKey).toString('base64');
export const publicPem=key=>key.export({type:'spki',format:'pem'}).toString();
export function createClaimFixtures(now=Date.now(),roles=demoKeys()){
 const trust=Object.fromEntries(Object.entries(roles).map(([role,k])=>[role,publicPem(k.publicKey)]));
 const packets=fixturePayloads(now).map(payload=>({payload,signatures:Object.fromEntries(Object.entries(roles).map(([role,k])=>[role,signPayload(payload,k.privateKey)]))}));
 return {packets,trust,roles};
}
function validSignature(publicPem,payload,signature){try{return typeof signature==='string'&&/^[A-Za-z0-9+/]{86}==$/.test(signature)&&verify(null,Buffer.from(canonical(payload)),createPublicKey(publicPem),Buffer.from(signature,'base64'));}catch{return false;}}
export function calculateClaim(p){
 // Holdback splits into the part a purchaser may take (transferred) and a supplier-kept defect reserve.
 const holdback=BigInt(p.holdbackWon);
 const transferred=holdback*BigInt(10000-terms.supplierReserveBps)/10000n;
 const purchasePrice=holdback*BigInt(terms.advanceBps)/10000n; // paid once, now, by the purchaser
 const serviceFee=transferred*BigInt(terms.serviceFeeBps)/10000n; // deducted from the supplier's advance
 const supplierNet=purchasePrice-serviceFee;
 return {currency:'KRW',holdbackWon:p.holdbackWon,transferredWon:Number(transferred),supplierReserveWon:Number(holdback-transferred),purchasePriceWon:Number(purchasePrice),serviceFeeWon:Number(serviceFee),supplierNetAdvanceWon:Number(supplierNet),purchaseDiscountWon:Number(transferred-purchasePrice),collectibleAtReleaseWon:Number(transferred),warrantyMonths:terms.warrantyMonths};
}
export function equalToken(a,b){if(typeof a!=='string'||typeof b!=='string')return false;const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);}
export function evaluateClaim(packet,trust,{assigned=false,now=Date.now()}={}){
 const p=packet?.payload;
 const fields=['schema','claimId','assetId','workOrder','scope','contractWon','acceptedWon','holdbackWon','completedAt','warrantyEndsAt','invoiceDigest','termsHash','issuedAt','buyerAccepted','defectNotice'];
 const shape=p&&typeof p==='object'&&!Array.isArray(p)&&Object.keys(p).length===fields.length&&fields.every(k=>Object.hasOwn(p,k));
 const numeric=shape&&['contractWon','acceptedWon','holdbackWon'].every(k=>Number.isSafeInteger(p[k])&&p[k]>=0&&p[k]<=10_000_000_000)&&p.contractWon>0&&p.acceptedWon>0&&p.holdbackWon>0;
 const schema=numeric&&p.schema==='hullwoven.mro-claim.v1'&&/^MRO-HB-2026-\d{3}$/.test(p.claimId)&&/^[a-f0-9]{64}$/.test(p.invoiceDigest);
 if(!schema)return {allowed:false,checks:[{id:'schema',label:'Claim packet',pass:false,detail:'The packet does not match the supported MRO claim schema.'}],plan:null,claimHash:null,termsHash,trust};
 const claimHash=digest(p),end=Date.parse(p.warrantyEndsAt),done=Date.parse(p.completedAt),issued=Date.parse(p.issuedAt);
 const sig=Object.fromEntries(['supplier','buyer','surveyor'].map(r=>[r,validSignature(trust[r],p,packet.signatures?.[r])]));
 const checks=[
  {id:'work',label:'Work order and accepted amount',pass:p.assetId===asset.id&&p.workOrder===asset.workOrder&&p.scope===asset.scope&&p.contractWon===asset.contractWon&&p.acceptedWon===asset.acceptedWon&&p.holdbackWon===asset.holdbackWon,detail:'Claim amount must match the buyer-approved work package.'},
  {id:'supplier',label:'Supplier signature',pass:sig.supplier,reason:sig.supplier?undefined:'signature',detail:'Ed25519 signature checked against the registered demo supplier key.'},
  {id:'buyer',label:'Buyer assignment consent',pass:p.buyerAccepted===true&&sig.buyer,reason:!sig.buyer?'signature':p.buyerAccepted!==true?'consent':undefined,detail:'The buyer must sign the exact accepted work and assignment terms.'},
  {id:'surveyor',label:'Independent inspection',pass:sig.surveyor,reason:sig.surveyor?undefined:'signature',detail:'A second registered key confirms the completed repair packet.'},
  {id:'terms',label:'Warranty and terms match',pass:p.termsHash===termsHash&&Number.isFinite(done)&&Number.isFinite(end)&&end>done&&end>now&&end-done<=terms.warrantyMonths*31*86400000,detail:'Versioned terms require an unexpired warranty period of at most 12 months.'},
  {id:'fresh',label:'Packet issued after completion',pass:Number.isFinite(issued)&&Number.isFinite(done)&&issued>=done&&issued<=now+60000,detail:'The signed claim must not be future-dated or predate work completion.'},
  {id:'dispute',label:'No open defect notice',pass:p.defectNotice===false,detail:p.defectNotice?'An open defect notice freezes assignment pending resolution.':'No defect notice is recorded in this illustrative packet.'},
  {id:'replay',label:'Claim not previously assigned',pass:!assigned,detail:assigned?'This work-order claim already has an assignment receipt.':'The unique work-order claim is still unassigned.'}
 ];
 const allowed=checks.every(c=>c.pass);
 return {allowed,checks,plan:allowed?calculateClaim(p):null,claimHash,termsHash,trust};
}
export function makeClaimReceipt(packet,evaluation,previousHash=null,now=Date.now()){
 if(!evaluation.allowed)throw new Error('Claim assignment denied');
 const body={schema:'hullwoven.mro-receipt.v1',network:'local-demo',assetId:asset.id,claimId:packet.payload.claimId,createdAt:new Date(now).toISOString(),claimHash:evaluation.claimHash,termsHash,terms,packet:{payload:packet.payload,signatures:packet.signatures},trust:evaluation.trust||null,plan:evaluation.plan,previousHash};
 const receiptHash=digest(body);
 return {...body,receiptHash,id:`HW-MRO-${receiptHash.slice(0,12).toUpperCase()}`};
}
export function verifyClaimReceipt(receipt,trust){
 const issues=[];
 try{const {receiptHash,id,...body}=receipt||{};if(digest(body)!==receiptHash||id!==`HW-MRO-${receiptHash.slice(0,12).toUpperCase()}`)issues.push('Receipt digest mismatch');if(receipt.termsHash!==termsHash||digest(receipt.terms)!==termsHash)issues.push('Terms mismatch');if(receipt.claimHash!==digest(receipt.packet.payload))issues.push('Claim digest mismatch');if(trust&&canonical(trust)!==canonical(receipt.trust))issues.push('Trust registry mismatch');const result=evaluateClaim(receipt.packet,trust||receipt.trust,{now:Date.parse(receipt.createdAt)});if(!result.allowed)issues.push(...result.checks.filter(c=>!c.pass).map(c=>c.label));if(canonical(result.plan)!==canonical(receipt.plan))issues.push('Assignment arithmetic mismatch');}catch{issues.push('Malformed receipt');}
 return {valid:issues.length===0,issues};
}
