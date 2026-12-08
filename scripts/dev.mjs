import { spawn } from 'node:child_process';
const children = [spawn(process.execPath,['server/index.mjs'],{stdio:'inherit'}),spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1'],{stdio:'inherit'})];
const stop=()=>children.forEach(c=>c.kill());
for(const s of ['SIGINT','SIGTERM']) process.on(s,stop);
children.forEach(c=>c.on('exit',code=>{if(code){stop();process.exitCode=code;}}));
