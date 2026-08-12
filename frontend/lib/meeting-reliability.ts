export type OrderedSegment = { id:string; startTimeMs:string; sequenceNumber:string };

export function mergeOrderedSegments<T extends OrderedSegment>(current:T[],incoming:T|T[]){
  const byId=new Map(current.map(item=>[item.id,item]));
  for(const item of Array.isArray(incoming)?incoming:[incoming])byId.set(item.id,item);
  return [...byId.values()].sort((a,b)=>Number(a.startTimeMs)-Number(b.startTimeMs)||Number(a.sequenceNumber)-Number(b.sequenceNumber)||a.id.localeCompare(b.id));
}

export function retryDelay(attempt:number,baseMs=400,capMs=8_000){return Math.min(capMs,baseMs*2**Math.max(0,attempt-1))}
export function retryableStatus(status:number){return status===408||status===425||status===429||status>=500}

export async function withRetry<T>(operation:(attempt:number)=>Promise<T>,options:{attempts?:number;baseMs?:number;shouldRetry?:(error:unknown)=>boolean;sleep?:(ms:number)=>Promise<void>}={}){
  const attempts=options.attempts??4,sleep=options.sleep??((ms:number)=>new Promise(resolve=>setTimeout(resolve,ms)));
  let last:unknown;
  for(let attempt=1;attempt<=attempts;attempt++)try{return await operation(attempt)}catch(error){last=error;if(attempt===attempts||!(options.shouldRetry?.(error)??true))throw error;await sleep(retryDelay(attempt,options.baseMs))}
  throw last;
}

export type ReliabilityState="idle"|"connecting"|"connected"|"reconnecting"|"failed"|"left";
export function transitionConnection(state:ReliabilityState,event:"connect"|"connected"|"interrupted"|"reconnected"|"failed"|"leave"):ReliabilityState{
  if(event==="leave")return "left";
  if(state==="left")return state;
  return {connect:"connecting",connected:"connected",interrupted:"reconnecting",reconnected:"connected",failed:"failed"}[event] as ReliabilityState;
}

export function recordingConsentResult(input:{connectedIdentities:string[];consentedIdentities:string[];recordingEnabled:boolean;storageConfigured:boolean}){
  if(!input.recordingEnabled)return {allowed:false,reason:"policy_disabled",missing:[]};
  const allowed=new Set(input.consentedIdentities),missing=input.connectedIdentities.filter(identity=>!allowed.has(identity));
  if(missing.length)return {allowed:false,reason:"missing_consent",missing};
  if(!input.storageConfigured)return {allowed:false,reason:"storage_unavailable",missing:[]};
  return {allowed:true,reason:"ready",missing:[]};
}
