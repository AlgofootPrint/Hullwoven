import {DatabaseSync} from 'node:sqlite';
import {randomBytes} from 'node:crypto';
import {digest,evaluateClaim,makeClaimReceipt} from './claim-core.mjs';

export function createClaimStore(filename=':memory:'){
 const db=new DatabaseSync(filename);
 db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
 CREATE TABLE IF NOT EXISTS claim_assignments(id TEXT PRIMARY KEY,claim_id TEXT UNIQUE NOT NULL,request_key TEXT UNIQUE NOT NULL,request_hash TEXT NOT NULL,receipt TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS ledger_meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS claim_registrations(claim_id TEXT PRIMARY KEY,at TEXT NOT NULL,cluster TEXT NOT NULL,signature TEXT NOT NULL,detail TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS claim_attempts(seq INTEGER PRIMARY KEY AUTOINCREMENT,at TEXT NOT NULL,outcome TEXT NOT NULL,reason TEXT NOT NULL,claim_hash TEXT);`);
 if(!db.prepare('PRAGMA table_info(claim_attempts)').all().some(c=>c.name==='claim_id'))db.exec('ALTER TABLE claim_attempts ADD COLUMN claim_id TEXT');
 const receipts=()=>db.prepare('SELECT receipt FROM claim_assignments ORDER BY rowid DESC').all().map(r=>JSON.parse(r.receipt));
 const record=(outcome,reason,claimHash,claimId)=>db.prepare('INSERT INTO claim_attempts(at,outcome,reason,claim_hash,claim_id) VALUES(?,?,?,?,?)').run(new Date().toISOString(),outcome,reason,claimHash||null,typeof claimId==='string'&&/^MRO-HB-\d{4}-\d{3}$/.test(claimId)?claimId:null);
 const audit=()=>db.prepare('SELECT * FROM claim_attempts ORDER BY seq DESC LIMIT 40').all();
 const assess=(packet,trust)=>evaluateClaim(packet,trust,{assigned:!!db.prepare('SELECT id FROM claim_assignments WHERE claim_id=?').get(packet?.payload?.claimId)});
 function commit(packet,trust,requestKey){
  if(typeof requestKey!=='string'||!/^[-a-zA-Z0-9]{8,80}$/.test(requestKey))return {status:400,error:'A valid idempotency key is required.'};
  if(!packet||typeof packet!=='object'||Array.isArray(packet))return {status:400,error:'A signed work-claim packet is required.'};
  const requestHash=digest(packet);
  db.exec('BEGIN IMMEDIATE');
  try{
   const prior=db.prepare('SELECT receipt,request_hash FROM claim_assignments WHERE request_key=?').get(requestKey);
   if(prior){db.exec('COMMIT');return prior.request_hash===requestHash?{status:200,receipt:JSON.parse(prior.receipt),replayed:true}:{status:409,error:'This request key was used for different claim evidence.'};}
   const evaluation=assess(packet,trust);
   if(!evaluation.allowed){record('blocked',evaluation.checks.filter(c=>!c.pass).map(c=>c.label).join(', '),evaluation.claimHash,packet.payload?.claimId);db.exec('COMMIT');return {status:422,error:'Assignment blocked by claim checks.',evaluation};}
   evaluation.trust=trust;
   const previous=receipts()[0];
   const receipt=makeClaimReceipt(packet,evaluation,previous?.receiptHash||null);
   db.prepare('INSERT INTO claim_assignments VALUES(?,?,?,?,?)').run(receipt.id,receipt.claimId,requestKey,requestHash,JSON.stringify(receipt));
   record('assigned',`${receipt.id} · simulated assignment`,receipt.claimHash,receipt.claimId);
   db.exec('COMMIT');return {status:201,receipt,replayed:false};
  }catch(error){db.exec('ROLLBACK');throw error;}
 }
 const newNamespace=()=>db.prepare('INSERT OR REPLACE INTO ledger_meta VALUES(?,?)').run('registry_ns',randomBytes(2).toString('hex'));
 if(!db.prepare('SELECT value FROM ledger_meta WHERE key=?').get('registry_ns'))newNamespace();
 const namespace=()=>db.prepare('SELECT value FROM ledger_meta WHERE key=?').get('registry_ns').value;
 const registrations=()=>Object.fromEntries(db.prepare('SELECT claim_id,detail FROM claim_registrations').all().map(r=>[r.claim_id,JSON.parse(r.detail)]));
 const saveRegistration=(claimId,detail)=>db.prepare('INSERT OR REPLACE INTO claim_registrations VALUES(?,?,?,?,?)').run(claimId,new Date().toISOString(),detail.cluster,detail.signature,JSON.stringify(detail));
 function reset(){db.exec('BEGIN IMMEDIATE');try{db.exec('DELETE FROM claim_assignments; DELETE FROM claim_attempts; DELETE FROM claim_registrations;');newNamespace();db.exec('COMMIT');}catch(error){db.exec('ROLLBACK');throw error;}}
 return {assess,commit,receipts,audit,record,reset,registrations,saveRegistration,namespace,close:()=>db.close()};
}
