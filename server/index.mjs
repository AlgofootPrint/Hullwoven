import http from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {resolve,extname,sep} from 'node:path';
import {randomBytes} from 'node:crypto';
import {asset,terms,termsHash,equalToken} from './claim-core.mjs';
import {startParties} from './party-signer.mjs';
import {createClaimStore} from './claim-store.mjs';
import {createChainRegistry,loadChainIdentities} from './chain-registry.mjs';

const host='127.0.0.1';
const port=Number(process.env.PORT||4318);
const dataDir=resolve('data');
await mkdir(dataDir,{recursive:true});
const testDb=process.env.HW_TEST_DB;
if(testDb&&!/^[-a-zA-Z0-9_.]+\.sqlite$/.test(testDb))throw new Error('HW_TEST_DB must be a plain .sqlite filename.');
const store=createClaimStore(resolve(dataDir,testDb?`claims-${testDb}`:'hullwoven-claims.sqlite'));
// Party keys never enter this server. Supplier, buyer and surveyor each run their own signer process
// (server/party-signer.mjs) with their own key file and HTTP address; HW_<ROLE>_SIGNER_URL points at one running elsewhere.
// This server holds the desk key alone, assembles the demo packets from each party's own signature, and asks the buyer
// and surveyor separately for co-signatures, each of which checks the receipt and the transaction itself.
const keyFileFor=role=>resolve(dataDir,testDb?`keys-${testDb}.${role}.json`:`party-${role}.json`);
const parties=await startParties({keyFileFor,testLedger:!!testDb,legacyFile:resolve(dataDir,testDb?`keys-${testDb}.json`:'demo-signer-keys.json')});
const {trust}=parties;
const packets=await parties.packets();
for(const sig of ['SIGINT','SIGTERM'])process.on(sig,()=>{parties.stop();process.exit(0);});
process.on('exit',()=>parties.stop());
// Demo Solana desk identity (gitignored). RPC defaults to devnet; HW_SOLANA_RPC may point at a local validator.
const identityFile=process.env.HW_SOLANA_IDENTITY;
if(identityFile&&!/^[-a-zA-Z0-9_.]+\.json$/.test(identityFile))throw new Error('HW_SOLANA_IDENTITY must be a plain .json filename in data/.');
// Namespaces exist only for isolated test/demo ledgers. The real desk uses none, so each claim id is assign-once per buyer key on-chain (whichever desk registers), forever.
// On-chain co-signers are the packet signer keys themselves (same Ed25519 key, Solana encoding), checked against the trust registry.
const cosigners={...parties.keys,sign:(kind,tx,context)=>parties.cosign(kind,tx,context)};
const chain=createChainRegistry({namespace:testDb?store.namespace:()=>'',identities:{...await loadChainIdentities(resolve(dataDir,identityFile||(testDb?`solana-${testDb}.json`:'solana-desk.json'))),cosigners}});
const token=randomBytes(32).toString('hex');
const staticDir=resolve('dist');
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.woff2':'font/woff2','.woff':'font/woff','.json':'application/json','.webm':'video/webm','.png':'image/png'};
const csp="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'self' https://api.devnet.solana.com; frame-ancestors 'none'; base-uri 'self'; object-src 'none'";

function json(res,status,data){res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});res.end(JSON.stringify(data));}
async function body(req){
 let bytes=0;const chunks=[];
 for await(const chunk of req){bytes+=chunk.length;if(bytes>64000)throw Object.assign(new Error('Evidence packet exceeds 64 KB.'),{status:413});chunks.push(chunk);}
 try{const parsed=JSON.parse(Buffer.concat(chunks).toString());if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw new Error();return parsed;}catch{throw Object.assign(new Error('Request must be a valid JSON object.'),{status:400});}
}
const failed=result=>result.checks.filter(c=>!c.pass).map(c=>c.label).join(', ');

const server=http.createServer(async(req,res)=>{
 res.setHeader('X-Content-Type-Options','nosniff');
 res.setHeader('Referrer-Policy','no-referrer');
 res.setHeader('X-Frame-Options','DENY');
 const hostHeader=req.headers.host||'';
 if(!/^(127\.0\.0\.1|localhost):\d+$/.test(hostHeader))return json(res,403,{error:'This demo is available on loopback only.'});
 const url=new URL(req.url||'/',`http://${hostHeader}`);
 try{
  if(url.pathname.startsWith('/api/')){
   if(req.method!=='GET'){
    const origin=req.headers.origin;
    const allowed=[`http://127.0.0.1:${port}`,`http://localhost:${port}`,'http://127.0.0.1:5188','http://localhost:5188'];
    if((origin&&!allowed.includes(origin))||!equalToken(req.headers['x-hw-session'],token))return json(res,403,{error:'Session check failed. Reload the desk and retry.'});
    if(!req.headers['content-type']?.startsWith('application/json'))return json(res,415,{error:'Use application/json.'});
   }
   if(req.method==='GET'&&url.pathname==='/api/claim-desk')return json(res,200,{asset,terms,termsHash,packets,trust,token,receipts:store.receipts(),audit:store.audit(),registrations:store.registrations(),mode:'local-demo'});
   if(req.method==='GET'&&url.pathname==='/api/chain/status')return json(res,200,await chain.status());
   if(req.method==='GET'&&url.pathname==='/api/claim/audit')return json(res,200,{audit:store.audit()});
   if(req.method==='GET'&&url.pathname==='/api/trust')return json(res,200,trust);
   if(req.method==='GET'&&url.pathname==='/api/health')return json(res,200,{ok:true,mode:'local-demo'});
   if(req.method==='POST'&&url.pathname==='/api/test/reset'&&testDb){store.reset();return json(res,200,{reset:true});}
   if(req.method==='POST'&&url.pathname==='/api/claim/verify'){
    const {packet}=await body(req);
    if(!packet||typeof packet!=='object')return json(res,400,{error:'A signed work-claim packet is required.'});
    const result=store.assess(packet,trust);
    store.record(result.allowed?'verified':'blocked',result.allowed?'All claim checks passed':failed(result),result.claimHash,packet.payload?.claimId);
    const {trust:_omit,...visible}=result;
    return json(res,200,visible);
   }
   if(req.method==='POST'&&url.pathname==='/api/claim/assign'){
    const {packet,requestKey}=await body(req);
    const result=store.commit(packet,trust,requestKey);
    if(result.evaluation){const {trust:_omit,...visible}=result.evaluation;result.evaluation=visible;}
    return json(res,result.status,result);
   }
   if(req.method==='POST'&&url.pathname==='/api/claim/register'){
    const {claimId}=await body(req);
    const receipt=store.receipts().find(r=>r.claimId===claimId);
    if(!receipt)return json(res,404,{error:'Record an assignment receipt before registering on-chain.'});
    const result=await chain.register({claimId,receiptHash:receipt.receiptHash,termsHash:receipt.termsHash,receipt});
    if(result.ok){const detail={cluster:result.cluster,signature:result.signature,memo:result.memo,...(result.authoritySignature?{authoritySignature:result.authoritySignature}:{}),...result.inspection.addresses,checks:result.inspection};store.saveRegistration(claimId,detail);store.record('registered',`${result.cluster} ${result.signature.slice(0,12)}…`,receipt.claimHash,claimId);return json(res,201,{registration:detail});}
    store.record('blocked',`On-chain registration: ${result.code}${result.reason?'/'+result.reason:''}`,receipt.claimHash,claimId);
    return json(res,['already-registered','slot-squatted','authority-invalid','cosigner-refused'].includes(result.code)?409:result.code==='unfunded'?402:502,{error:result.message,code:result.code,reason:result.reason,...(result.party?{party:result.party}:{})});
   }
   const lifecycle=url.pathname.match(/^\/api\/claim\/(freeze|thaw|release)$/);
   if(req.method==='POST'&&lifecycle){
    const action=lifecycle[1];const {claimId}=await body(req);
    const prior=store.registrations()[claimId];
    if(!prior){store.record('blocked',`On-chain ${action}: state/not-registered`,null,claimId);return json(res,404,{error:'Only a claim registered on-chain can change state.',code:'state',reason:'not-registered'});}
    const receipt=store.receipts().find(r=>r.claimId===claimId);
    const result=await chain.act(action,claimId,{receipt});
    // Refused actions are logged too: the audit trail records every attempt.
    if(!result.ok){store.record('blocked',`On-chain ${action}: ${result.code}${result.reason?'/'+result.reason:''}`,null,claimId);return json(res,result.code==='state'||result.code==='cosigner-refused'?409:502,{error:result.message,code:result.code,reason:result.reason,...(result.party?{party:result.party}:{})});}
    const detail={...prior,[`${action}Signature`]:result.signature,checks:result.inspection};store.saveRegistration(claimId,detail);
    store.record({freeze:'frozen',thaw:'thawed',release:'released'}[action],`${prior.cluster} ${result.signature.slice(0,12)}…`,null,claimId);
    return json(res,200,{registration:detail});
   }
   return json(res,404,{error:'API route not found.'});
  }
  if(req.method!=='GET'&&req.method!=='HEAD')return json(res,405,{error:'Method not allowed.'});
  let filePath=resolve(staticDir,'.'+decodeURIComponent(url.pathname));
  if(!filePath.startsWith(staticDir+sep)&&filePath!==staticDir)return json(res,403,{error:'Invalid path.'});
  if(!extname(filePath))filePath=resolve(staticDir,'index.html');
  if(!existsSync(filePath))return json(res,404,{error:'File not found. Run npm run build first.'});
  const content=await readFile(filePath);
  res.writeHead(200,{'content-type':types[extname(filePath)]||'application/octet-stream','cache-control':'no-cache','Content-Security-Policy':csp});
  res.end(req.method==='HEAD'?undefined:content);
 }catch(error){json(res,error.status||500,{error:error.status?error.message:'The desk could not complete this request. Retry safely.'});}
});
server.listen(port,host,()=>process.stdout.write(`Hullwoven local demo: http://${host}:${port}\n`));
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>server.close(()=>{store.close();process.exit(0);}));
