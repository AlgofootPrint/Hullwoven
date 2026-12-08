import {useCallback,useEffect,useRef,useState,type CSSProperties} from 'react';
import {Anchor,ArrowDown,ArrowUpRight,Check,CircleAlert,Download,FileCheck2,Fingerprint,Loader2,LockKeyhole,ShieldCheck,X} from 'lucide-react';
import {runWitness} from './solana.mjs';
import {tr,type CopyKey,type Locale,copy} from './copy';
import {Mark,HullDrawing} from './brand';
import {RegistryPanel,type ChainStatus,type Registration} from './Registry';

type Payload={claimId:string;assetId:string;workOrder:string;scope:string;contractWon:number;acceptedWon:number;holdbackWon:number;completedAt:string;warrantyEndsAt:string;issuedAt:string;buyerAccepted:boolean;defectNotice:boolean;invoiceDigest:string;termsHash:string};
type Packet={payload:Payload;signatures:Record<string,string>};
type Plan={currency:string;holdbackWon:number;transferredWon:number;supplierReserveWon:number;purchasePriceWon:number;serviceFeeWon:number;supplierNetAdvanceWon:number;purchaseDiscountWon:number;collectibleAtReleaseWon:number;warrantyMonths:number};
type CheckResult={id:string;label:string;pass:boolean;detail:string;reason?:'signature'|'consent'};
type Evaluation={allowed:boolean;checks:CheckResult[];plan:Plan|null;claimHash:string|null;termsHash:string};
type Receipt={id:string;claimId:string;receiptHash:string;termsHash:string;claimHash:string;createdAt:string;previousHash:string|null;plan:Plan};
type AuditRow={seq:number;at:string;outcome:'verified'|'blocked'|'assigned'|'registered'|'frozen'|'thawed'|'released';reason:string;claim_id?:string|null};
type Asset={id:string;vessel:string;route:string;supplier:string;buyer:string;workOrder:string;scope:string;contractWon:number;acceptedWon:number;holdbackWon:number;completedAt:string;warrantyEndsAt:string;illustrative:boolean};
type Desk={asset:Asset;terms:{version:string;advanceBps:number;serviceFeeBps:number;supplierReserveBps:number;warrantyMonths:number};termsHash:string;packets:Packet[];token:string;receipts:Receipt[];audit:AuditRow[];registrations:Record<string,Registration>;mode:string};
type Wallet={publicKey:{toString():string};connect:()=>Promise<{publicKey:{toString():string}}>;signTransaction:(tx:unknown)=>Promise<unknown>};

const CASES=['accepted','changed','unapproved','disputed','custom'] as const;
const CUSTOM=4;
const CHECK_IDS=['schema','work','supplier','buyer','surveyor','terms','fresh','dispute','replay'] as const;
const LABEL_TO_ID:Record<string,typeof CHECK_IDS[number]>={'Claim packet':'schema','Work order and accepted amount':'work','Supplier signature':'supplier','Buyer assignment consent':'buyer','Independent inspection':'surveyor','Warranty and terms match':'terms','Packet issued after completion':'fresh','No open defect notice':'dispute','Claim not previously assigned':'replay'};

const won=(n:number,l:Locale)=>!Number.isFinite(n)?'—':new Intl.NumberFormat(l==='ko'?'ko-KR':'en-US',{style:'currency',currency:'KRW',maximumFractionDigits:0}).format(n);
const day=(s:string,l:Locale)=>Number.isNaN(Date.parse(s))?'—':new Intl.DateTimeFormat(l==='ko'?'ko-KR':'en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(s));
const stamp=(s:string,l:Locale)=>new Intl.DateTimeFormat(l==='ko'?'ko-KR':'en-GB',{hour:'2-digit',minute:'2-digit',second:'2-digit',day:'numeric',month:'short'}).format(new Date(s));
const short=(h:unknown,n=10)=>typeof h==='string'&&h.length>n+6?`${h.slice(0,n)}…${h.slice(-6)}`:String(h??'—');
const reducedMotion=()=>typeof matchMedia==='function'&&matchMedia('(prefers-reduced-motion: reduce)').matches;

function useTicker(target:number){
 const [value,setValue]=useState(target);
 const from=useRef(0);
 useEffect(()=>{
  if(reducedMotion()){setValue(target);from.current=target;return;}
  const start=performance.now(),origin=from.current,span=target-origin;let frame=0;
  const tick=(now:number)=>{const p=Math.min(1,(now-start)/650);const eased=1-Math.pow(1-p,3);setValue(Math.round(origin+span*eased));if(p<1)frame=requestAnimationFrame(tick);else from.current=target;};
  frame=requestAnimationFrame(tick);return()=>cancelAnimationFrame(frame);
 },[target]);
 return value;
}
function Money({value,locale}:{value:number;locale:Locale}){const v=useTicker(value);return <span className="num" data-value={value}><span aria-hidden="true">{won(v,locale)}</span><span className="sr-only">{won(value,locale)}</span></span>;}

export default function ClaimApp(){
 const [locale,setLocale]=useState<Locale>(()=>{try{const l=localStorage.getItem('hullwoven.locale');if(l==='en'||l==='ko')return l;}catch{}return navigator.language?.startsWith('ko')?'ko':'en';});
 const t=useCallback((k:CopyKey,v?:Record<string,string|number>)=>tr(k,locale,v),[locale]);
 const [desk,setDesk]=useState<Desk|null>(null);
 const [loadFailed,setLoadFailed]=useState(false);
 const [error,setError]=useState<''|'verify'|'assign'>('');
 const [scenario,setScenario]=useState(0);
 const [evaluation,setEvaluation]=useState<Evaluation|null>(null);
 const [receipt,setReceipt]=useState<Receipt|null>(null);
 const [busy,setBusy]=useState<''|'verify'|'assign'|'witness'|'register'|'freeze'|'thaw'|'release'>('');
 const [chain,setChain]=useState<{status:string;signature:string;ok:boolean}>({status:'',signature:'',ok:false});
 const requestKey=useRef(crypto.randomUUID());
 const receiptRef=useRef<HTMLElement>(null),decisionRef=useRef<HTMLElement>(null);

 useEffect(()=>{document.documentElement.lang=locale;document.title=tr('meta.title',locale);try{localStorage.setItem('hullwoven.locale',locale);}catch{}},[locale]);
 const load=useCallback(()=>{setLoadFailed(false);fetch('/api/claim-desk').then(async r=>{if(!r.ok)throw new Error();setDesk(await r.json());}).catch(()=>setLoadFailed(true));},[]);
 useEffect(load,[load]);
 const [chainStatus,setChainStatus]=useState<ChainStatus|null>(null);
 const [regError,setRegError]=useState('');
 const [retry,setRetry]=useState<(()=>void)|null>(null);
 const loadChain=useCallback(()=>{fetch('/api/chain/status').then(r=>r.ok?r.json():null).then(setChainStatus).catch(()=>setChainStatus(null));},[]);
 useEffect(loadChain,[loadChain]);
 const refreshAudit=()=>fetch('/api/claim/audit').then(r=>r.ok?r.json():null).then(d=>d&&setDesk(o=>o?{...o,audit:d.audit}:o)).catch(()=>{});

 const [draft,setDraft]=useState('');
 const [draftError,setDraftError]=useState('');
 const parsedDraft=(()=>{if(scenario!==CUSTOM)return null;try{const p=JSON.parse(draft);return p&&typeof p==='object'&&p.payload&&typeof p.payload==='object'?p as Packet:null;}catch{return null;}})();
 const packet=scenario===CUSTOM?parsedDraft:desk?.packets[scenario]??null;
 const asset=desk?.asset;
 const plan=evaluation?.plan??null;
 const activeReceipt=receipt??desk?.receipts.find(r=>r.claimId===packet?.payload.claimId)??null;
 const latestReceipt=receipt??desk?.receipts[0]??null;
 const passed=evaluation?.checks.filter(c=>c.pass).length??0;
 const registration=latestReceipt?desk?.registrations?.[latestReceipt.claimId]:undefined;
 const stage=registration&&receipt?6:receipt?5:evaluation?.allowed?3:evaluation?2:1;
 const stepNames=['case','verify','split','record','register'] as const;

 async function post(path:string,data:unknown){
  if(!desk)throw new Error(t('error.generic'));
  const response=await fetch(path,{method:'POST',headers:{'content-type':'application/json','x-hw-session':desk.token},body:JSON.stringify(data)});
  const result=await response.json().catch(()=>({}));
  if(!response.ok)throw Object.assign(new Error(result.error||t('error.generic')),{evaluation:result.evaluation,code:typeof result.code==='string'?[result.code,typeof result.reason==='string'?result.reason:'',result.party==='buyer'||result.party==='surveyor'?result.party:''].join('/').replace(/\/+$/,''):''});
  return result;
 }
 async function verify(){
  if(scenario===CUSTOM&&!parsedDraft){setDraftError(t('custom.invalid'));return;}
  if(!packet)return;setBusy('verify');setError('');setReceipt(null);setChain({status:'',signature:'',ok:false});
  try{setEvaluation(await post('/api/claim/verify',{packet}));if(window.matchMedia('(max-width:1080px)').matches)requestAnimationFrame(()=>decisionRef.current?.scrollIntoView({behavior:reducedMotion()?'auto':'smooth',block:'start'}));}
  catch(e){setError('verify');const ev=(e as {evaluation?:Evaluation}).evaluation;if(ev)setEvaluation(ev);}
  finally{setBusy('');refreshAudit();}
 }
 async function assign(){
  if(!packet||!evaluation?.allowed)return;setBusy('assign');setError('');
  try{const result=await post('/api/claim/assign',{packet,requestKey:requestKey.current});setReceipt(result.receipt);setDesk(o=>o?{...o,receipts:[result.receipt,...o.receipts.filter(r=>r.id!==result.receipt.id)]}:o);requestAnimationFrame(()=>receiptRef.current?.scrollIntoView({behavior:reducedMotion()?'auto':'smooth',block:'start'}));}
  catch(e){setError('assign');const ev=(e as {evaluation?:Evaluation}).evaluation;if(ev)setEvaluation(ev);}
  finally{setBusy('');refreshAudit();}
 }
 async function register(){
  if(!latestReceipt)return;setBusy('register');setRegError('');
  try{const result=await post('/api/claim/register',{claimId:latestReceipt.claimId});setDesk(o=>o?{...o,registrations:{...o.registrations,[latestReceipt.claimId]:result.registration}}:o);}
  catch(e){setRegError((e as {code?:string}).code||'generic');setRetry(()=>register);}
  finally{setBusy('');refreshAudit();loadChain();}
 }
 async function lifecycle(action:'freeze'|'thaw'|'release'){
  if(!latestReceipt)return;setBusy(action);setRegError('');
  try{const result=await post(`/api/claim/${action}`,{claimId:latestReceipt.claimId});setDesk(o=>o?{...o,registrations:{...o.registrations,[latestReceipt.claimId]:result.registration}}:o);}
  catch(e){setRegError((e as {code?:string}).code||'generic');setRetry(()=>()=>lifecycle(action));}
  finally{setBusy('');refreshAudit();}
 }
 async function anchor(){
  if(!latestReceipt)return;setBusy('witness');setChain({status:'',signature:'',ok:false});
  try{
   const w=window as unknown as {solana?:Wallet;phantom?:{solana?:Wallet}};
   const provider=w.phantom?.solana||w.solana;
   if(!provider)throw new Error(t('error.wallet'));
   const result=await runWitness({receiptHash:latestReceipt.receiptHash,termsHash:latestReceipt.termsHash},provider,{onStatus:s=>setChain(c=>({...c,status:s}))});
   setChain({status:t('receipt.confirmed'),signature:result.signature,ok:true});
  }catch(e){setChain({status:(e as Error).message,signature:'',ok:false});}
  finally{setBusy('');}
 }
 function selectCase(i:number){if(i===CUSTOM&&desk&&!draft)setDraft(JSON.stringify(desk.packets[0],null,2));setDraftError('');setScenario(i);setEvaluation(null);setReceipt(null);setError('');setChain({status:'',signature:'',ok:false});requestKey.current=crypto.randomUUID();}
 function download(){
  if(!latestReceipt)return;
  const blob=new Blob([JSON.stringify(latestReceipt,null,2)],{type:'application/json'});
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=`${latestReceipt.id}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
 }
 const hasCopy=(k:string)=>Object.hasOwn(copy,k);
 const checkText=(c:CheckResult)=>{const id=CHECK_IDS.includes(c.id as typeof CHECK_IDS[number])?c.id:'schema';const sigKey=`check.${id}.fail.signature`;const detail=id==='schema'?t('check.schema.fail'):!c.pass&&c.reason==='signature'&&hasCopy(sigKey)?t(sigKey as CopyKey):t(`check.${id}.${c.pass?'pass':'fail'}` as CopyKey);return {label:t(`check.${id}` as CopyKey),detail};};
 const caseLetter=(id:string)=>{const i=desk?.packets.findIndex(p=>p.payload.claimId===id)??-1;return i>=0?`${String.fromCharCode(65+i)} · `:'';};
 const auditReason=(row:AuditRow)=>{if(['registered','frozen','thawed','released'].includes(row.outcome)&&!row.reason.startsWith('MRO-')&&!/^(Defect|Warranty)/.test(row.reason))return `${t(`audit.reason.${row.outcome}` as CopyKey)} · ${row.reason}`;const chainBlock=/^On-chain (registration|freeze|thaw|release): ([a-z-]+)(?:\/([a-z-]+))?$/.exec(row.reason);if(chainBlock){const [,act,code,sub]=chainBlock;const key=sub&&code==='state'&&hasCopy(`registry.state.${sub}`)?`registry.state.${sub}`:sub&&code==='cosigner-refused'&&hasCopy(`registry.cosign.${sub}`)?`registry.cosign.${sub}`:hasCopy(`registry.err.${code}`)?`registry.err.${code}`:'registry.err.generic';return t('audit.reason.chainBlocked',{action:t(`audit.action.${act}` as CopyKey),reason:t(key as CopyKey)});}if(row.outcome==='assigned')return row.reason.replace('simulated assignment',t('audit.assigned').toLowerCase());if(row.reason==='All claim checks passed')return t('audit.allPassed');return row.reason.split(', ').map(l=>LABEL_TO_ID[l]?t(`check.${LABEL_TO_ID[l]}` as CopyKey):l).join(' · ');};
 const decision=evaluation?.allowed?'pass':evaluation?'block':'idle';
 const holdPct=asset?Math.round(asset.holdbackWon/asset.acceptedWon*100):10;

 return <div className="app">
  <a className="skip" href="#desk">{t('nav.skip')}</a>
  <header className="topbar">
   <a className="brand" href="#top" aria-label="Hullwoven"><Mark/><span className="wordmark">Hullwoven</span><span className="brand-tag">{t('brand.tagline')}</span></a>
   <nav className="topnav" aria-label="Primary"><a href="#desk">{t('nav.desk')}</a><a href="#audit">{t('nav.audit')}</a><a href="#method">{t('nav.method')}</a></nav>
   <div className="top-actions">
    <div className="lang" role="group" aria-label={t('lang.label')}>
     <button type="button" aria-pressed={locale==='en'} onClick={()=>setLocale('en')} lang="en">EN</button>
     <button type="button" aria-pressed={locale==='ko'} onClick={()=>setLocale('ko')} lang="ko">한국어</button>
    </div>
    <span className="net-pill"><i aria-hidden="true"/><span className="net-long">{t(chainStatus?.cluster==='localnet'?'network.pill.localnet':chainStatus?.cluster==='custom'?'network.pill.custom':'network.pill')}</span><span className="net-short" aria-hidden="true">{chainStatus?.cluster??'devnet'}</span></span>
   </div>
  </header>

  <main id="top">
   <section className="hero" aria-labelledby="hero-title">
    <HullDrawing/>
    <div className="hero-copy">
     <p className="eyebrow eyebrow-light">{t('hero.eyebrow')}</p>
     <h1 id="hero-title"><span>{t('hero.title1')}</span><span className="accent-line">{t('hero.title2')}</span></h1>
     <p className="hero-body">{t('hero.body')}</p>
     <div className="hero-actions"><a className="btn btn-signal" href="#desk">{t('hero.cta')}<ArrowDown size={17} aria-hidden="true"/></a><a className="btn btn-ghost-light" href="#method">{t('hero.secondary')}</a></div>
     <p className="hero-disclaimer"><LockKeyhole size={14} aria-hidden="true"/>{t('hero.disclaimer')}</p>
    </div>
    <Ticket asset={asset} locale={locale} t={t} holdPct={holdPct} failed={loadFailed}/>
   </section>

   <section className="how" aria-labelledby="how-title">
    <div className="section-head"><p className="eyebrow">{t('how.eyebrow')}</p><h2 id="how-title">{t('how.title')}</h2></div>
    <ol className="how-steps">{([1,2,3] as const).map(n=><li key={n}><span className="how-num">0{n}</span><h3>{t(`how.${n}.title` as CopyKey)}</h3><p>{t(`how.${n}.body` as CopyKey)}</p></li>)}</ol>
   </section>

   <section id="desk" className="desk" aria-labelledby="desk-title" tabIndex={-1}>
    <div className="section-head"><p className="eyebrow">{t('desk.eyebrow')}</p><h2 id="desk-title">{t('desk.title')}</h2><p className="lede">{t('desk.body')}</p></div>
    <ol className="stepper" aria-label={t('step.progress')}>{stepNames.map((s,i)=>{const n=i+1;const state=evaluation&&!evaluation.allowed&&n===2?'blocked':n<stage?'done':n===stage?'current':'todo';return <li key={s} className={`step step-${state}`} aria-current={state==='current'?'step':undefined}><span className="step-dot" aria-hidden="true">{state==='done'?<Check size={13}/>:state==='blocked'?<X size={13}/>:n}</span><span className="step-label">{t(`step.${s}` as CopyKey)}</span></li>;})}</ol>
    <p className="step-caption" aria-hidden="true">{t('step.caption',{n:Math.min(stage,5),name:t(`step.${stepNames[Math.min(stage,5)-1]}` as CopyKey)})}</p>

    {loadFailed&&<div className="banner banner-bad" role="alert"><CircleAlert size={18} aria-hidden="true"/><span>{t('error.load')}</span><button type="button" className="btn btn-small" onClick={load}>{t('error.retry')}</button></div>}
    {error&&<div className="banner banner-bad" role="alert"><CircleAlert size={18} aria-hidden="true"/><span>{t(error==='verify'?'error.verify':'error.assign')}</span><button type="button" className="btn btn-small" onClick={error==='verify'?verify:assign} disabled={!!busy}>{t('error.retry')}</button></div>}

    <div className="workbench">
     <div className="evidence-col">
      <fieldset className="cases">
       <legend>{t('cases.legend')}</legend>
       {CASES.map((c,i)=><label key={c} className={`case ${scenario===i?'case-on':''}`}>
        <input type="radio" name="case" value={i} checked={scenario===i} onChange={()=>selectCase(i)} disabled={!desk||!!busy}/>
        <span className="case-index" aria-hidden="true">{String.fromCharCode(65+i)}</span>
        <span className="case-text"><strong>{t(`case.${c}` as CopyKey)}</strong><small>{t(`case.${c}.hint` as CopyKey)}</small></span>
       </label>)}
      </fieldset>

      {scenario===CUSTOM&&<div className="custom">
       <label htmlFor="custom-json"><strong>{t('custom.label')}</strong><small>{t('custom.help')}</small></label>
       <textarea id="custom-json" spellCheck={false} value={draft} onChange={e=>{setDraft(e.target.value);setDraftError('');setEvaluation(null);setReceipt(null);requestKey.current=crypto.randomUUID();}} rows={12} translate="no" aria-invalid={!!draftError} aria-describedby={draftError?'custom-error':undefined}/>
       <div className="custom-actions"><button type="button" className="btn btn-small" onClick={()=>{if(desk)setDraft(JSON.stringify(desk.packets[0],null,2));setDraftError('');setEvaluation(null);}}>{t('custom.reset')}</button>{draftError&&<span id="custom-error" className="custom-error" role="alert">{draftError}</span>}</div>
      </div>}
      <article className="packet" aria-labelledby="packet-title">
       <header className="packet-head"><Fingerprint size={18} aria-hidden="true"/><div><h3 id="packet-title">{t('packet.title')}</h3><code translate="no">{packet?.payload.claimId??'—'}</code></div><span className="tag">{packet?.payload.workOrder??'—'}</span></header>
       {packet&&asset?<>
        <dl className="facts">
         <div><dt>{t('packet.vessel')}</dt><dd>{asset.vessel}</dd></div>
         <div><dt>{t('packet.scope')}</dt><dd>{packet.payload.scope}</dd></div>
         <div className={packet.payload.holdbackWon!==asset.holdbackWon?'fact-flag':''}><dt>{t('packet.holdback')}</dt><dd className="num">{won(packet.payload.holdbackWon,locale)}</dd></div>
         <div className={!packet.payload.buyerAccepted?'fact-flag':''}><dt>{t('packet.buyerAccepted')}</dt><dd>{packet.payload.buyerAccepted?t('packet.yes'):t('packet.no')}</dd></div>
         <div className={packet.payload.defectNotice?'fact-flag':''}><dt>{t('packet.defect')}</dt><dd>{packet.payload.defectNotice?t('packet.open'):t('packet.none')}</dd></div>
         <div><dt>{t('packet.issued')}</dt><dd>{day(packet.payload.issuedAt,locale)}</dd></div>
        </dl>
        <div className="signers"><span className="mini-label">{t('packet.signers')}</span><ul>{(['supplier','buyer','surveyor'] as const).map(r=><li key={r}><ShieldCheck size={14} aria-hidden="true"/><span>{t(`role.${r}` as CopyKey)}</span><code translate="no">{typeof packet.signatures?.[r]==='string'?packet.signatures[r].slice(0,8):'—'}</code></li>)}</ul></div>
        <p className="fine signed-note">{t('packet.signedNote')}</p>
        <div className="digests"><div><span className="mini-label">{t('packet.invoice')}</span><code translate="no">{short(packet.payload.invoiceDigest,16)}</code></div><div><span className="mini-label">{t('packet.terms')} {desk?.terms.version}</span><code translate="no">{short(packet.payload.termsHash,16)}</code></div></div>
       </>:scenario===CUSTOM&&desk?<p className="packet-invalid" role="status"><CircleAlert size={16} aria-hidden="true"/>{t('custom.invalidCard')}</p>:<div className="skeleton" aria-hidden="true"><i/><i/><i/></div>}
      </article>
     </div>

     <section ref={decisionRef} className={`decision decision-${decision}`} aria-labelledby="decision-title" aria-live="polite">
      <div className="decision-status"><span className="status-dot" aria-hidden="true"/><span>{t(`decision.${decision}` as CopyKey)}</span>{evaluation&&<span className="decision-count">{t('decision.count',{n:passed,t:evaluation.checks.length})}</span>}</div>
      <h3 id="decision-title">{t(`decision.${decision}.title` as CopyKey)}</h3>
      <p>{t(`decision.${decision}.body` as CopyKey)}</p>
      <button type="button" className="btn btn-primary" onClick={verify} disabled={!desk||!!busy} aria-busy={busy==='verify'}>{busy==='verify'?<><Loader2 size={17} className="spin" aria-hidden="true"/>{t('decision.verifying')}</>:<>{evaluation?t('decision.reverify'):t('decision.verify')}<ShieldCheck size={17} aria-hidden="true"/></>}</button>
      <p className="fine"><LockKeyhole size={13} aria-hidden="true"/>{t('decision.boundary')}</p>
      {evaluation&&<ul className="checks" key={`${scenario}-${evaluation.claimHash}-${passed}`}>{[...evaluation.checks].sort((a,b)=>Number(a.pass)-Number(b.pass)).map((c,i)=>{const {label,detail}=checkText(c);return <li key={c.id} className={c.pass?'ok':'bad'} style={{'--i':i} as CSSProperties}><span className="check-icon" aria-hidden="true">{c.pass?<Check size={14}/>:<X size={14}/>}</span><div><strong>{label}</strong><small>{detail}</small></div><span className="sr-only">{c.pass?'✓':'✗'}</span></li>;})}</ul>}
      {!evaluation&&<ul className="checks checks-idle" aria-label={t('decision.idle')}>{CHECK_IDS.filter(id=>id!=='schema').map((id,i)=><li key={id}><span className="check-icon" aria-hidden="true">{i+1}</span><div><strong>{t(`check.${id}` as CopyKey)}</strong></div></li>)}</ul>}
     </section>
     {plan&&<div className="split-slot"><Split plan={plan} locale={locale} t={t}/>
      {evaluation?.allowed&&!activeReceipt&&<button type="button" className="btn btn-signal btn-wide" onClick={assign} disabled={!!busy} aria-busy={busy==='assign'}>{busy==='assign'?<><Loader2 size={17} className="spin" aria-hidden="true"/>{t('split.recording')}</>:<>{t('split.record')}<FileCheck2 size={17} aria-hidden="true"/></>}</button>}
     </div>}
    </div>
   </section>

   <section id="receipt" ref={receiptRef} className="receipt-zone" aria-labelledby="receipt-title" tabIndex={-1}>
    {latestReceipt?<article className="receipt">
     <div className="receipt-perf" aria-hidden="true"/>
     <header className="receipt-head"><div><p className="eyebrow">{t('receipt.eyebrow')}</p><h2 id="receipt-title" translate="no">{latestReceipt.id}</h2></div><span className="stamp">{t('receipt.status')}</span></header>
     <dl className="receipt-grid">
      <div><dt>{t('receipt.claim')}</dt><dd translate="no">{latestReceipt.claimId}</dd></div>
      <div><dt>{t('receipt.created')}</dt><dd>{stamp(latestReceipt.createdAt,locale)}</dd></div>
      <div><dt>{t('receipt.net')}</dt><dd className="num">{won(latestReceipt.plan.supplierNetAdvanceWon,locale)}</dd></div>
      <div><dt>{t('receipt.collect')}</dt><dd className="num">{won(latestReceipt.plan.collectibleAtReleaseWon,locale)}</dd></div>
      <div><dt>{t('receipt.release')}</dt><dd>{asset?day(asset.warrantyEndsAt,locale):'—'}</dd></div>
      <div><dt>{t('split.reserve')}</dt><dd className="num">{won(latestReceipt.plan.supplierReserveWon,locale)}</dd></div>
      <div className="wide"><dt>{t('receipt.hash')}</dt><dd><code translate="no">{latestReceipt.receiptHash}</code></dd></div>
      <div className="wide"><dt>{t('receipt.terms')}</dt><dd><code translate="no">{latestReceipt.termsHash}</code></dd></div>
      <div className="wide"><dt>{t('receipt.previous')}</dt><dd>{latestReceipt.previousHash?<code translate="no">{latestReceipt.previousHash}</code>:t('receipt.genesis')}</dd></div>
     </dl>
     <RegistryPanel registration={registration} status={chainStatus} busy={busy==='register'} error={regError} onRetry={retry??undefined} onRegister={register} onAction={lifecycle} acting={busy==='freeze'||busy==='thaw'||busy==='release'?busy:''} t={t}/>
     <div className="receipt-actions">
      <button type="button" className="btn btn-primary" onClick={download}><Download size={17} aria-hidden="true"/>{t('receipt.download')}</button>
      <button type="button" className="btn btn-outline" onClick={anchor} disabled={!!busy||chain.ok} aria-busy={busy==='witness'}>{busy==='witness'?<><Loader2 size={17} className="spin" aria-hidden="true"/>{t('receipt.anchoring')}</>:chain.ok?<><Check size={17} aria-hidden="true"/>{t('receipt.anchored')}</>:<><Anchor size={17} aria-hidden="true"/>{t('receipt.anchor')}</>}</button>
     </div>
     <p className="fine">{t('receipt.anchorNote')}</p>
     {chain.status&&<div className={`banner ${chain.ok?'banner-ok':'banner-warn'}`} role="status"><span>{chain.status}</span>{chain.signature&&<a href={`https://explorer.solana.com/tx/${chain.signature}?cluster=devnet`} target="_blank" rel="noreferrer">{t('receipt.explorer')}<ArrowUpRight size={14} aria-hidden="true"/></a>}</div>}
     <div className="cli"><span>{t('receipt.verifyHint')}</span><code translate="no">npm run verify -- {latestReceipt.id}.json</code></div>
    </article>:<div className="receipt-empty"><FileCheck2 size={20} aria-hidden="true"/><h2 id="receipt-title" className="sr-only">{t('nav.receipt')}</h2><p>{t('receipt.empty')}</p></div>}
   </section>

   <section id="audit" className="audit" aria-labelledby="audit-title">
    <div className="section-head"><p className="eyebrow">{t('audit.eyebrow')}</p><h2 id="audit-title">{t('audit.title')}</h2></div>
    {desk&&desk.audit.length>0?<ol className="timeline">{desk.audit.slice(0,8).map(row=><li key={row.seq} className={`tl tl-${row.outcome}`}><span className="tl-dot" aria-hidden="true"/><time dateTime={row.at}>{stamp(row.at,locale)}</time><span className={`badge badge-${row.outcome}`}>{t(`audit.${row.outcome}` as CopyKey)}</span><span className="tl-reason">{row.claim_id&&!row.reason.startsWith(row.claim_id)&&<code className="tl-claim" translate="no">{caseLetter(row.claim_id)}{row.claim_id}</code>}{auditReason(row)}</span></li>)}</ol>:<p className="empty">{t('audit.empty')}</p>}
   </section>

   <section id="method" className="method" aria-labelledby="method-title">
    <div className="section-head"><p className="eyebrow">{t('method.eyebrow')}</p><h2 id="method-title">{t('method.title')}</h2></div>
    <div className="method-cols">
     <div className="method-card method-yes"><h3><Check size={18} aria-hidden="true"/>{t('method.does')}</h3><ul>{([1,2,3,4] as const).map(n=><li key={n}>{t(`method.does.${n}` as CopyKey)}</li>)}</ul></div>
     <div className="method-card method-no"><h3><X size={18} aria-hidden="true"/>{t('method.not')}</h3><ul>{([1,2,3,4] as const).map(n=><li key={n}>{t(`method.not.${n}` as CopyKey)}</li>)}</ul></div>
    </div>
   </section>
  </main>

  <footer className="footer"><span className="footer-brand"><Mark size={22}/>Hullwoven</span><span>{t('footer.line')}</span><a href="#top">{t('footer.top')} ↑</a></footer>
 </div>;
}

function Ticket({asset,locale,t,holdPct,failed}:{asset?:Asset;locale:Locale;t:(k:CopyKey,v?:Record<string,string|number>)=>string;holdPct:number;failed:boolean}){
 if(!asset)return <aside className="ticket ticket-loading" aria-label={t('ticket.label')}><p>{failed?t('error.load'):t('ticket.loading')}</p></aside>;
 return <aside className="ticket" aria-label={t('ticket.label')}>
  <div className="ticket-top"><span className="mini-label">{t('ticket.label')}</span><code translate="no">{asset.workOrder}</code></div>
  <p className="ticket-vessel">{asset.vessel}<span>{t('fixture.scope')}</span></p>
  <div className="ticket-amount"><span className="mini-label">{t('ticket.accepted')}</span><strong className="num">{won(asset.acceptedWon,locale)}</strong><small>{t('ticket.contract')} <span className="num">{won(asset.contractWon,locale)}</span></small></div>
  <div className="bar" role="img" aria-label={`${t('ticket.paid')} ${100-holdPct}%, ${t('ticket.held')} ${holdPct}%`}><span className="bar-paid" style={{flexGrow:100-holdPct}}/><span className="bar-held" style={{flexGrow:holdPct}}/></div>
  <div className="ticket-split"><div><i className="key key-paid" aria-hidden="true"/><span>{t('ticket.paid')}</span><strong className="num">{won(asset.acceptedWon-asset.holdbackWon,locale)}</strong></div><div><i className="key key-held" aria-hidden="true"/><span>{t('ticket.held')}</span><strong className="num">{won(asset.holdbackWon,locale)}</strong></div></div>
  <div className="ticket-dates"><div><span>{t('ticket.completed')}</span><strong>{day(asset.completedAt,locale)}</strong></div><span className="ticket-arrow" aria-hidden="true"/><div><span>{t('ticket.release')}</span><strong>{day(asset.warrantyEndsAt,locale)}</strong></div></div>
  <p className="ticket-foot"><span>{t('ticket.months',{n:12})}</span><span className="ticket-stamp">{t('ticket.stamp')}</span></p>
 </aside>;
}

function Split({plan,locale,t}:{plan:Plan;locale:Locale;t:(k:CopyKey)=>string}){
 const share=plan.transferredWon/plan.holdbackWon*100;
 return <div className="split">
  <div className="split-head"><p className="eyebrow">{t('split.eyebrow')}</p><h4>{t('split.title')}</h4><strong className="split-total"><Money value={plan.holdbackWon} locale={locale}/></strong></div>
  <div className="bar bar-split" role="img" aria-label={`${t('split.transferred')} ${won(plan.transferredWon,locale)}, ${t('split.reserve')} ${won(plan.supplierReserveWon,locale)}`}><span className="bar-assign" style={{flexGrow:share}}/><span className="bar-reserve" style={{flexGrow:100-share}}/></div>
  <div className="split-legend"><span><i className="key key-assign" aria-hidden="true"/>{t('split.transferred')} <b className="num">{won(plan.transferredWon,locale)}</b></span><span><i className="key key-reserve" aria-hidden="true"/>{t('split.reserve')} <b className="num">{won(plan.supplierReserveWon,locale)}</b></span></div>
  <div className="ledger">
   <div className="ledger-col"><span className="mini-label">{t('split.now')}</span>
    <div className="row"><span>{t('split.price')}</span><Money value={plan.purchasePriceWon} locale={locale}/></div>
    <div className="row minus"><span>{t('split.fee')}</span><span className="num">−{won(plan.serviceFeeWon,locale)}</span></div>
    <div className="row total"><span>{t('split.net')}</span><Money value={plan.supplierNetAdvanceWon} locale={locale}/></div>
   </div>
   <div className="ledger-col"><span className="mini-label">{t('split.release')}</span>
    <div className="row"><span>{t('split.collect')}</span><Money value={plan.collectibleAtReleaseWon} locale={locale}/></div>
    <div className="row"><span>{t('split.reserveRelease')}</span><span className="num">{won(plan.supplierReserveWon,locale)}</span></div>
    <div className="row total"><span>{t('split.discount')}</span><Money value={plan.purchaseDiscountWon} locale={locale}/></div>
   </div>
  </div>
  <p className="fine split-note"><CircleAlert size={13} aria-hidden="true"/>{t('split.note')}</p>
 </div>;
}
