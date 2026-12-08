import {mkdir,writeFile} from 'node:fs/promises';
import {createWitnessTransaction} from '../src/solana.mjs';
import {Keypair} from '@solana/web3.js';
const report={at:new Date().toISOString(),network:'devnet',method:'getLatestBlockhash',writes:false};
try{
 const response=await fetch('https://api.devnet.solana.com',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'getLatestBlockhash',params:[{commitment:'confirmed'}]}),signal:AbortSignal.timeout(15000)});
 const rpc=await response.json();
 if(!response.ok||rpc.error||!rpc.result?.value?.blockhash)throw new Error(rpc.error?.message||`RPC HTTP ${response.status}`);
 const key=Keypair.generate();const tx=await createWitnessTransaction({receiptHash:'a'.repeat(64),termsHash:'b'.repeat(64)},key.publicKey.toString(),rpc.result.value.blockhash);tx.sign(key);
 report.pass=tx.verifySignatures();report.slot=rpc.result.context.slot;report.lastValidBlockHeight=rpc.result.value.lastValidBlockHeight;report.serializedBytes=tx.serialize().length;report.note='Read-only real devnet blockhash; transaction signed locally, never submitted. No witness confirmation claimed.';
}catch(error){report.pass=false;report.error=error.message;report.note='Live network integration not verified.';process.exitCode=1;}
await mkdir('test-results/evidence',{recursive:true});await writeFile('test-results/evidence/solana-rpc-smoke.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
