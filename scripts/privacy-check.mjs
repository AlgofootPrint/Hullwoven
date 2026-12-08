import {readdir,readFile,mkdir,writeFile,lstat} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {join,relative,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
const root=resolve('.');
const publicRoots=['.gitignore','.env.example','package.json','package-lock.json','index.html','tsconfig.json','vite.config.ts','playwright.config.ts','README.md','ARCHITECTURE.md','SECURITY.md','THIRD-PARTY-NOTICES.md','LICENSE','src','server','scripts','public','tests','submission'];
const findings=[],files=[];
const forbidden=/(^|\/)(Brain|hackathon|\.agents|research|playbooks|templates|validation|data|node_modules|test-results|\.env)(\/|$)|source-winners\.docx|PRIVATE-SYSTEM-README|START-PROMPT/;
async function walk(path){const info=await lstat(path);if(info.isSymbolicLink()){findings.push('Symbolic link: '+relative(root,path));return;}if(info.isDirectory()){for(const entry of await readdir(path))await walk(join(path,entry));}else files.push(path);}
for(const path of publicRoots){if(!existsSync(path)){findings.push('Missing public path: '+path);continue;}await walk(resolve(path));}
const patterns=[/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,/gh[pousr]_[A-Za-z0-9]{30,}/,/sk-[A-Za-z0-9]{32,}/,/AKIA[A-Z0-9]{16}/];
for(const file of files){const name=relative(root,file).replaceAll('\\','/');if(forbidden.test(name)&&name!=='.env.example')findings.push('Forbidden source path: '+name);const text=await readFile(file,'utf8');if(patterns.some(p=>p.test(text)))findings.push('Potential embedded credential: '+name);}
const git=(...args)=>spawnSync('git',args,{encoding:'utf8'});
let gitState='not initialized';
if(existsSync('.git')){
 gitState='inspected';
 for(const args of [['ls-files'],['diff','--cached','--name-only'],['log','--all','--name-only','--format=']]){const r=git(...args);if(r.status!==0&&args[0]!=='log')findings.push('Could not inspect '+args.join(' '));for(const line of (r.stdout||'').split('\n').filter(Boolean))if(forbidden.test(line)&&line!=='.env.example')findings.push('Forbidden Git path: '+line);}
 for(const path of ['Brain/AGENTS.md','hackathon/STATE.md','data/demo.sqlite','.env','node_modules/example']){if(git('check-ignore','-q',path).status!==0)findings.push('Ignore rule missing for '+path);}
 const staged=git('diff','--cached').stdout||'';if(patterns.some(p=>p.test(staged)))findings.push('Potential credential in staged diff');
}
const built=[];
async function checkBuilt(path){for(const entry of await readdir(path,{withFileTypes:true})){const p=join(path,entry.name);if(entry.isDirectory())await checkBuilt(p);else{const name=relative(root,p).replaceAll('\\','/');built.push(name);if(forbidden.test(name))findings.push('Forbidden build path: '+name);const content=await readFile(p,'utf8');if(patterns.some(rx=>rx.test(content)))findings.push('Potential credential in build: '+name);}}}
if(existsSync('dist'))await checkBuilt('dist');
const report={at:new Date().toISOString(),pass:findings.length===0,scope:'Explicit public source allowlist, Git index/history when initialized, and production build. No release archive created.',gitState,publicFiles:files.map(p=>relative(root,p).replaceAll('\\','/')),buildFiles:built,findings};
await mkdir('test-results/evidence',{recursive:true});await writeFile('test-results/evidence/privacy.json',JSON.stringify(report,null,2));console.log(JSON.stringify({pass:report.pass,gitState,sourceFiles:files.length,buildFiles:built.length,findings},null,2));process.exitCode=report.pass?0:1;
