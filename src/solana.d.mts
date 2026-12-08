export const MEMO_PROGRAM: string;
export const DEVNET_RPC: string;
export function witnessMemo(receipt: {receiptHash:string;termsHash:string}):string;
export function createWitnessTransaction(receipt: {receiptHash:string;termsHash:string}, signer:string, blockhash:string):Promise<import('@solana/web3.js').Transaction>;
export function matchesWitness(transaction: unknown, receipt: {receiptHash:string;termsHash:string}, signer:string):boolean;
export function runWitness(receipt:{receiptHash:string;termsHash:string},provider:unknown,options?:{signal?:AbortSignal;timeoutMs?:number;pollMs?:number;onStatus?:(message:string)=>void;onSubmitted?:(signature:string)=>void;connection?:unknown}):Promise<{signature:string;receiptHash:string}>;
