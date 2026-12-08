import {ArrowUpRight,Check,Copy,Coins,Flame,Link2,Loader2,Lock,Snowflake,Sun,Users} from 'lucide-react';
import {useState,type ReactNode} from 'react';
import type {CopyKey} from './copy';

export type ChainStatus={cluster:'devnet'|'localnet'|'custom';rpc:string;desk:string;purchaser:string;authority?:string|null;cosigners?:{buyer:string;surveyor:string}|null;threshold?:string|null;balanceSol:number|null;reachable:boolean};
export type Registration={cluster:string;signature:string;memo:string;registry:string;mint:string;holderAccount:string;authority?:string;authoritySignature?:string;freezeSignature?:string;thawSignature?:string;releaseSignature?:string;checks:{valid:boolean;frozen:boolean;released?:boolean;redeemable?:boolean;authorityMode?:'cosigned'|'desk'|null;issues:string[]}};
type Action='freeze'|'thaw'|'release';

const short=(s:string)=>`${s.slice(0,6)}…${s.slice(-6)}`;
export function explorer(kind:'tx'|'address',id:string,cluster:string,rpc?:string){
 const q=cluster==='devnet'?'?cluster=devnet':cluster==='localnet'?`?cluster=custom&customUrl=${encodeURIComponent(rpc||'http://127.0.0.1:8899')}`:'';
 return `https://explorer.solana.com/${kind}/${id}${q}`;
}

export function RegistryPanel({registration,status,busy,error,onRetry,onRegister,onAction,acting,t}:{registration?:Registration;status:ChainStatus|null;busy:boolean;error:string;onRetry?:()=>void;onRegister:()=>void;onAction:(a:Action)=>void;acting:Action|'';t:(k:CopyKey,v?:Record<string,string|number>)=>string}){
 const [copied,setCopied]=useState(false);
 const [sigCopied,setSigCopied]=useState(false);
 const frozen=!!registration?.checks.frozen,released=!!registration?.checks.released,cosigned=registration?.checks.authorityMode==='cosigned';
 const copySig=async()=>{if(!registration)return;try{await navigator.clipboard.writeText(registration.signature);setSigCopied(true);setTimeout(()=>setSigCopied(false),1600);}catch{}};
 const actionBtn=(a:Action,icon:ReactNode)=>ActionButton({a,icon,acting,onAction,label:t(`registry.${a}` as CopyKey)});
 const cluster=registration?.cluster??status?.cluster??'devnet';
 const unfunded=status&&status.reachable&&(status.balanceSol??0)<0.01;
 const copy=async()=>{if(!status)return;try{await navigator.clipboard.writeText(status.desk);setCopied(true);setTimeout(()=>setCopied(false),1600);}catch{}};
 return <section className={`registry ${registration?'registry-done':''}`} aria-labelledby="registry-title">
  <header className={`registry-head ${frozen?'registry-head-frozen':released?'registry-head-released':''}`}>
   <span className="registry-icon" aria-hidden="true">{frozen?<Snowflake size={18}/>:released?<Flame size={18}/>:<Link2 size={18}/>}</span>
   <div><p className="eyebrow">{t('registry.eyebrow')}</p><h3 id="registry-title">{frozen?t('registry.frozenTitle'):released?t('registry.releasedTitle'):registration?t('registry.doneTitle'):t('registry.title')}</h3></div>
   <span className="tag" translate="no">{cluster}</span>
  </header>
  {registration?<>
   <ul className="registry-facts">
    <li><Lock size={15} aria-hidden="true"/><span>{t('registry.fact.once')}</span><a href={explorer('address',registration.registry,registration.cluster,status?.rpc)} target="_blank" rel="noreferrer"><code translate="no">{short(registration.registry)}</code></a></li>
    <li><Coins size={15} aria-hidden="true"/><span>{released?t('registry.fact.tokenBurned'):t('registry.fact.token')}</span><a href={explorer('address',registration.mint,registration.cluster,status?.rpc)} target="_blank" rel="noreferrer"><code translate="no">{short(registration.mint)}</code></a></li>
    <li><Check size={15} aria-hidden="true"/><span>{released?t('registry.fact.supplyZero'):t('registry.fact.fixed')}</span></li>
    <li>{released?<Flame size={15} aria-hidden="true"/>:<Snowflake size={15} aria-hidden="true"/>}<span>{released?t('registry.fact.released'):frozen?t('registry.fact.frozen'):cosigned?t('registry.fact.freeze'):t('registry.fact.legacy')}</span></li>
    {cosigned&&registration.authority&&<li className="fact-wide"><Users size={15} aria-hidden="true"/><span>{t('registry.cosigners')}</span><a href={explorer('address',registration.authority,registration.cluster,status?.rpc)} target="_blank" rel="noreferrer"><code translate="no">{short(registration.authority)}</code></a></li>}
   </ul>
   <div className={`banner ${!registration.checks.valid?'banner-warn':frozen||released?'banner-quiet':'banner-ok'}`} role="status">
    <span title={registration.checks.valid?undefined:registration.checks.issues.join(' · ')}>{registration.checks.valid?t('registry.verified'):t('registry.invalidState',{n:registration.checks.issues.length})}</span>
    <a href={explorer('tx',registration.signature,registration.cluster,status?.rpc)} target="_blank" rel="noreferrer">{t('registry.openReg')}<ArrowUpRight size={14} aria-hidden="true"/></a>
   </div>
   <p className="fine registry-sig"><span>{t('registry.sigLabel')}</span><button type="button" className="sig-copy" onClick={copySig} title={registration.signature}><code translate="no">{short(registration.signature)}</code>{sigCopied?<Check size={13} aria-hidden="true"/>:<Copy size={13} aria-hidden="true"/>}<span className="sr-only">{sigCopied?t('registry.copied'):t('registry.copy')}</span></button></p>
   {released?<div className="banner banner-ok registry-released" role="status"><Flame size={16} aria-hidden="true"/><span>{t('registry.releasedNote')}</span>{registration.releaseSignature&&<a href={explorer('tx',registration.releaseSignature,registration.cluster,status?.rpc)} target="_blank" rel="noreferrer">{t('registry.openRelease')}<ArrowUpRight size={14} aria-hidden="true"/></a>}</div>
   :frozen?<><div className="banner banner-bad registry-frozen" role="status"><Snowflake size={16} aria-hidden="true"/><span>{t('registry.frozenNote')}</span>{registration.freezeSignature&&<a href={explorer('tx',registration.freezeSignature,registration.cluster,status?.rpc)} target="_blank" rel="noreferrer">{t('registry.openFreeze')}<ArrowUpRight size={14} aria-hidden="true"/></a>}</div>
    <div className="registry-defect"><p>{t('registry.thawPrompt')}</p><div className="registry-actions">{actionBtn('thaw',<Sun size={14} aria-hidden="true"/>)}</div></div></>
   :<div className="registry-defect"><p>{t('registry.defectPrompt')}</p><div className="registry-actions">{actionBtn('freeze',<Snowflake size={14} aria-hidden="true"/>)}{registration.checks.redeemable&&actionBtn('release',<Flame size={14} aria-hidden="true"/>)}</div></div>}
   {cosigned&&!released&&<p className="fine registry-cosign"><Users size={13} aria-hidden="true"/>{registration.freezeSignature||registration.thawSignature?t('registry.signedBy'):t('registry.demoKeys')}</p>}
   {error&&<ErrorBanner code={error} onRetry={onRetry} busy={busy||!!acting} t={t}/>}
  </>:<>
   <p className="registry-body">{t('registry.body')}</p>
   <button type="button" className="btn btn-signal" onClick={onRegister} disabled={busy||!status?.reachable||!!unfunded} aria-busy={busy} aria-describedby={unfunded?'registry-fund':undefined}>{busy?<><Loader2 size={17} className="spin" aria-hidden="true"/>{t('registry.registering')}</>:<><Link2 size={17} aria-hidden="true"/>{unfunded?t('registry.ctaFund'):t('registry.cta',{cluster})}</>}</button>
   <div className="registry-desk">
    {status===null?<span>{t('registry.checking')}</span>:!status.reachable?<span>{t('registry.unreachable')}</span>:<>
     <span>{t('registry.desk')}</span><code translate="no">{short(status.desk)}</code>
     <button type="button" className="btn btn-small" onClick={copy}>{copied?<Check size={14} aria-hidden="true"/>:<Copy size={14} aria-hidden="true"/>}{copied?t('registry.copied'):t('registry.copy')}</button>
     <span className="registry-bal">{t('registry.balance',{sol:(status.balanceSol??0).toFixed(3)})}</span>
    </>}
   </div>
   {status?.cosigners&&<div className="registry-desk registry-cosigners"><span>{t('registry.cosigners')}</span><span className="cosigner"><span>{t('role.buyer')}</span><code translate="no">{short(status.cosigners.buyer)}</code></span><span className="cosigner"><span>{t('role.surveyor')}</span><code translate="no">{short(status.cosigners.surveyor)}</code></span></div>}
   {unfunded&&<p className="fine" id="registry-fund">{status?.cluster==='devnet'?t('registry.fundDevnet'):t('registry.fundLocal')}</p>}
   {error&&<ErrorBanner code={error} onRetry={onRetry} busy={busy||!!acting} t={t}/>}
  </>}
 </section>;
}

const ERR_CODES=['already-registered','slot-squatted','authority-invalid','unfunded','rpc','failed','state','config','cosigner-refused'];
const COSIGN_REASONS=['trust','consent','receipt','not-signed','transaction','other-receipt','other-purchaser','not-registered','other-desk','role','unavailable'];
const STATE_REASONS=['not-registered','released','already-frozen','not-frozen','frozen','not-redeemable'];
// Localized, code-based chain error with a retry where retrying can help.
function ErrorBanner({code,onRetry,busy,t}:{code:string;onRetry?:()=>void;busy:boolean;t:(k:CopyKey,v?:Record<string,string|number>)=>string}){
 const [main,sub,party]=code.split('/');
 const known=ERR_CODES.includes(main)?main:'generic';
 const detail=known==='cosigner-refused'&&sub&&COSIGN_REASONS.includes(sub)?' '+t(`registry.cosign.${sub}` as CopyKey):'';
 const head=known==='cosigner-refused'&&(party==='buyer'||party==='surveyor')?t('registry.err.cosigner-refused-by',{party:t(`role.${party}` as CopyKey).toLowerCase()}):t(`registry.err.${known}` as CopyKey);
 const text=known==='state'&&sub&&STATE_REASONS.includes(sub)?t(`registry.state.${sub}` as CopyKey):head+detail;
 const retryable=['rpc','failed','unfunded','generic'].includes(known);
 return <div className="banner banner-warn registry-error" role="alert"><span>{text}</span>{retryable&&onRetry&&<button type="button" className="btn btn-small" onClick={onRetry} disabled={busy}>{t('error.retry')}</button>}</div>;
}

// Kept last in the file: plain lifecycle button with a busy spinner.
function ActionButton({a,icon,acting,onAction,label}:{a:Action;icon:ReactNode;acting:Action|'';onAction:(a:Action)=>void;label:string}){
 return <button type="button" className="btn btn-small" onClick={()=>onAction(a)} disabled={!!acting} aria-busy={acting===a}>{acting===a?<Loader2 size={14} className="spin" aria-hidden="true"/>:icon}{label}</button>;
}
