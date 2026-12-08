// Explicit --devnet test only. Uses a fresh in-memory test key and free devnet SOL.
// Never loads user wallet keys or submits to mainnet.
import {Connection,Keypair} from '@solana/web3.js';
import {setTimeout as delay} from 'node:timers/promises';
import {mkdir,writeFile} from 'node:fs/promises';
import {createClaimFixtures,evaluateClaim,makeClaimReceipt} from '../server/claim-core.mjs';
import {createWitnessTransaction,matchesWitness,DEVNET_RPC} from '../src/solana.mjs';
const report={at:new Date().toISOString(),network:'devnet',rpc:DEVNET_RPC,pass:false};
try{
 const connection=new Connection(DEVNET_RPC,{commitment:'confirmed',disableRetryOnRateLimit:true,fetch:(url,options)=>fetch(url,{...options,signal:AbortSignal.timeout(15000)})});
 const key=Keypair.generate();
 report.signer=key.publicKey.toString();
 console.log('Requesting free devnet SOL for a fresh ephemeral test key.');
 const airdrop=await connection.requestAirdrop(key.publicKey,50000000);
 for(let i=0;i<20;i++){const s=(await connection.getSignatureStatuses([airdrop])).value[0];if(s?.err)throw new Error('Devnet airdrop failed');if(s?.confirmationStatus==='confirmed'||s?.confirmationStatus==='finalized')break;if(i===19)throw new Error('Devnet airdrop confirmation timed out');await delay(750);}
 const {packets,trust}=createClaimFixtures();const evaluation=evaluateClaim(packets[0],trust);evaluation.trust=trust;const receipt=makeClaimReceipt(packets[0],evaluation);
 const bh=await connection.getLatestBlockhash('confirmed');
 const tx=await createWitnessTransaction(receipt,key.publicKey.toString(),bh.blockhash);tx.sign(key);
 console.log('Submitting one hash-only devnet memo. No real funds or token transfers.');
 const signature=await connection.sendRawTransaction(tx.serialize(),{skipPreflight:false,maxRetries:2});
 for(let i=0;i<30;i++){const parsed=await connection.getParsedTransaction(signature,{commitment:'confirmed',maxSupportedTransactionVersion:0});if(parsed){if(!matchesWitness(parsed,receipt,key.publicKey.toString()))throw new Error('Exact witness verification failed');report.pass=true;report.signature=signature;report.slot=parsed.slot;report.explorer=`https://explorer.solana.com/tx/${signature}?cluster=devnet`;report.receipt=receipt;break;}if(i===29)throw new Error('Witness confirmation not observed');await delay(750);}
}catch(error){report.error=error.message;process.exitCode=1;}
await mkdir('test-results/evidence',{recursive:true});await writeFile('test-results/evidence/solana-devnet-witness.json',JSON.stringify(report,null,2));console.log(JSON.stringify({...report,receipt:report.receipt?{id:report.receipt.id,receiptHash:report.receipt.receiptHash}:undefined},null,2));
