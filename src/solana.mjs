export const MEMO_PROGRAM = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
export const DEVNET_RPC = 'https://api.devnet.solana.com';
export function witnessMemo(receipt) {
  if (!receipt || !/^[a-f0-9]{64}$/.test(receipt.receiptHash) || !/^[a-f0-9]{64}$/.test(receipt.termsHash)) throw new Error('A valid receipt is required.');
  return `HW1|${receipt.receiptHash}|${receipt.termsHash}`;
}
export async function createWitnessTransaction(receipt, signer, blockhash) {
  const {Transaction, TransactionInstruction, PublicKey} = await import('@solana/web3.js');
  const {Buffer} = await import('buffer');
  const key = new PublicKey(signer);
  const tx = new Transaction({feePayer:key,recentBlockhash:blockhash});
  tx.add(new TransactionInstruction({programId:new PublicKey(MEMO_PROGRAM),keys:[{pubkey:key,isSigner:true,isWritable:false}],data:Buffer.from(witnessMemo(receipt),'utf8')}));
  return tx;
}
export function matchesWitness(transaction, receipt, signer) {
  if (!transaction || transaction.meta?.err !== null) return false;
  const message=transaction.transaction?.message;
  const signed=message?.accountKeys?.some(k=>k.signer && String(k.pubkey)===signer);
  return !!signed && !!message?.instructions?.some(i=>String(i.programId)===MEMO_PROGRAM && i.parsed===witnessMemo(receipt));
}

// All submission/confirmation traffic uses the pinned devnet HTTP endpoint.
// Signing is separate from sending, so abandoning a wallet prompt cannot send later.
export async function runWitness(receipt, provider, options = {}) {
  if (!provider?.connect || !provider?.signTransaction) throw new Error('A Solana browser wallet is required. Install or unlock your wallet, then retry.');
  const signal = AbortSignal.any([options.signal || new AbortController().signal, AbortSignal.timeout(options.timeoutMs || 60000)]);
  const status = options.onStatus || (() => {});
  async function wait(promise) {
    signal.throwIfAborted();
    let abort;
    const canceled = new Promise((_,reject) => { abort=()=>reject(signal.reason); signal.addEventListener('abort',abort,{once:true}); });
    try { return await Promise.race([promise,canceled]); }
    finally { signal.removeEventListener('abort',abort); }
  }
  signal.throwIfAborted();
  const connection = options.connection || await import('@solana/web3.js').then(m=>new m.Connection(DEVNET_RPC,{commitment:'confirmed',disableRetryOnRateLimit:true,fetch:(url,init)=>fetch(url,{...init,signal})}));
  signal.throwIfAborted();
  const wallet = await wait(provider.connect());
  const signer = wallet.publicKey.toString();
  status('Reading the Solana devnet blockhash…');
  const bh = await wait(connection.getLatestBlockhash('confirmed'));
  const tx = await createWitnessTransaction(receipt,signer,bh.blockhash);
  signal.throwIfAborted();
  const expectedMessage = new Uint8Array(tx.serializeMessage());
  status('Review the devnet memo in your wallet. Signing alone does not submit it.');
  const signed = await wait(provider.signTransaction(tx));
  signal.throwIfAborted();
  const message = signed.serializeMessage();
  if (message.length!==expectedMessage.length || message.some((byte,i)=>byte!==expectedMessage[i]) || !signed.verifySignatures()) throw new Error('Wallet returned a changed or incorrectly signed transaction. Nothing was submitted.');
  const signature = await wait(connection.sendRawTransaction(signed.serialize(),{skipPreflight:false,maxRetries:2}));
  options.onSubmitted?.(signature);
  status('Submitted to devnet. Checking the exact memo and signer over HTTP…');
  for (;;) {
    signal.throwIfAborted();
    const confirmed = await wait(connection.getParsedTransaction(signature,{commitment:'confirmed',maxSupportedTransactionVersion:0}));
    if (confirmed) {
      if (!matchesWitness(confirmed,receipt,signer)) throw new Error('The returned transaction does not match the exact successful witness. Confirmation is not verified.');
      return {signature,receiptHash:receipt.receiptHash};
    }
    await wait(new Promise(resolve=>setTimeout(resolve,options.pollMs || 1000)));
  }
}
