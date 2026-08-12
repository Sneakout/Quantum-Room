export type EvaluationOutcome = {type:string;title:string;evidenceSegmentIds:string[]};
export type EvaluationCase = {id:string;expected:EvaluationOutcome[];forbiddenClaims?:string[];contradictions?:Array<{leftSegmentId:string;rightSegmentId:string}>};
export type EvaluationPrediction = {outcomes:EvaluationOutcome[];latencyMs?:number;estimatedCostUsd?:number};

const words=(value:string)=>new Set(value.toLowerCase().replace(/[^a-z0-9 ]/g," ").split(/\s+/).filter(Boolean));
export function titleSimilarity(a:string,b:string){const x=words(a),y=words(b);if(!x.size&&!y.size)return 1;const intersection=[...x].filter(word=>y.has(word)).length;return intersection/(x.size+y.size-intersection)}
export function matchOutcome(candidate:EvaluationOutcome,expected:EvaluationOutcome[]){return expected.map(item=>({item,score:item.type===candidate.type?titleSimilarity(item.title,candidate.title):0})).sort((a,b)=>b.score-a.score)[0]}

export function scoreIntelligenceCase(testCase:EvaluationCase,prediction:EvaluationPrediction){
  const matches=prediction.outcomes.map(outcome=>({outcome,match:matchOutcome(outcome,testCase.expected)}));
  const accepted=matches.filter(entry=>entry.match?.score>=0.5);
  const matchedExpected=new Set(accepted.map(entry=>entry.match!.item));
  const tp=accepted.length,fp=prediction.outcomes.length-tp,fn=testCase.expected.length-matchedExpected.size;
  let cited=0,correctEvidence=0;
  for(const entry of accepted){const expectedIds=new Set(entry.match!.item.evidenceSegmentIds);for(const id of entry.outcome.evidenceSegmentIds){cited++;if(expectedIds.has(id))correctEvidence++}}
  const forbidden=(testCase.forbiddenClaims??[]).filter(claim=>prediction.outcomes.some(item=>titleSimilarity(item.title,claim)>=0.5));
  const contradictionMisses=(testCase.contradictions??[]).filter(pair=>!prediction.outcomes.some(item=>item.evidenceSegmentIds.includes(pair.leftSegmentId)&&item.evidenceSegmentIds.includes(pair.rightSegmentId)));
  const precision=tp+fp===0?1:tp/(tp+fp),recall=tp+fn===0?1:tp/(tp+fn);
  return {caseId:testCase.id,itemPrecision:precision,itemRecall:recall,itemF1:2*precision*recall/(precision+recall||1),evidencePrecision:cited?correctEvidence/cited:1,hallucinations:Math.max(fp,forbidden.length),contradictionMisses:contradictionMisses.length,latencyMs:prediction.latencyMs??0,estimatedCostUsd:prediction.estimatedCostUsd??0};
}

export function aggregateIntelligenceScores(scores:ReturnType<typeof scoreIntelligenceCase>[]){const mean=(key:keyof typeof scores[number])=>scores.reduce((sum,row)=>sum+Number(row[key]),0)/(scores.length||1);return {cases:scores.length,itemPrecision:mean("itemPrecision"),itemRecall:mean("itemRecall"),itemF1:mean("itemF1"),evidencePrecision:mean("evidencePrecision"),hallucinations:scores.reduce((sum,row)=>sum+row.hallucinations,0),contradictionMisses:scores.reduce((sum,row)=>sum+row.contradictionMisses,0),p95LatencyMs:[...scores].sort((a,b)=>a.latencyMs-b.latencyMs)[Math.max(0,Math.ceil(scores.length*.95)-1)]?.latencyMs??0,totalEstimatedCostUsd:scores.reduce((sum,row)=>sum+row.estimatedCostUsd,0)};}

export function evaluateBudgets(metrics:ReturnType<typeof aggregateIntelligenceScores>,budgets={minimumEvidencePrecision:.9,maximumHallucinations:0,maximumContradictionMisses:0,maximumP95LatencyMs:45_000,maximumAverageCostUsd:.1}){const failures:string[]=[];if(metrics.evidencePrecision<budgets.minimumEvidencePrecision)failures.push("evidence_precision");if(metrics.hallucinations>budgets.maximumHallucinations)failures.push("hallucinations");if(metrics.contradictionMisses>budgets.maximumContradictionMisses)failures.push("contradictions");if(metrics.p95LatencyMs>budgets.maximumP95LatencyMs)failures.push("latency");if(metrics.totalEstimatedCostUsd/(metrics.cases||1)>budgets.maximumAverageCostUsd)failures.push("cost");return {passed:failures.length===0,failures}}
