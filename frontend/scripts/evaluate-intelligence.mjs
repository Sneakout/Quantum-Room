import fs from "node:fs/promises";
import {aggregateIntelligenceScores,evaluateBudgets,scoreIntelligenceCase} from "../lib/intelligence-evaluation.ts";
import {estimateIntelligenceCost,intelligenceModel,MEETING_INTELLIGENCE_PROMPT} from "../lib/intelligence-prompts.ts";

const dataset=JSON.parse(await fs.readFile(new URL("../evaluations/trusted-intelligence.v1.json",import.meta.url),"utf8"));
const predictionPath=process.argv.find(value=>value.startsWith("--predictions="))?.split("=")[1];
let predictions=predictionPath?JSON.parse(await fs.readFile(predictionPath,"utf8")):Object.fromEntries(dataset.cases.map(testCase=>[testCase.id,{outcomes:testCase.expected,latencyMs:0,estimatedCostUsd:0}]));
if(process.argv.includes("--live")){
  if(!process.env.OPENAI_API_KEY||process.env.OPENAI_API_KEY==="ROTATE_REQUIRED")throw new Error("Set a rotated OPENAI_API_KEY before running a live evaluation.");
  const model=intelligenceModel();predictions={};
  for(const testCase of dataset.cases){
    const started=Date.now();const response=await fetch("https://api.openai.com/v1/responses",{method:"POST",headers:{Authorization:`Bearer ${process.env.OPENAI_API_KEY}`,"Content-Type":"application/json"},body:JSON.stringify({model,store:false,input:[{role:"system",content:MEETING_INTELLIGENCE_PROMPT.system},{role:"user",content:testCase.segments.map(segment=>`[${segment.id}] ${segment.speaker}: ${segment.text}`).join("\n")}],text:{format:{type:"json_schema",name:"trusted_intelligence_eval",strict:true,schema:{type:"object",additionalProperties:false,required:["outcomes"],properties:{outcomes:{type:"array",items:{type:"object",additionalProperties:false,required:["type","title","evidenceSegmentIds"],properties:{type:{enum:["decision","action","question","risk"]},title:{type:"string"},evidenceSegmentIds:{type:"array",items:{type:"string"}}}}}}}}}})});const body=await response.json();if(!response.ok)throw new Error(body.error?.message??`Evaluation failed: ${response.status}`);const output=body.output?.flatMap(item=>item.content??[]).find(item=>item.type==="output_text")?.text;if(!output)throw new Error(`No output for ${testCase.id}`);const usage=body.usage??{};predictions[testCase.id]={...JSON.parse(output),latencyMs:Date.now()-started,estimatedCostUsd:estimateIntelligenceCost(model,usage.input_tokens??0,usage.output_tokens??0).estimatedUsd};
  }
}
const scores=dataset.cases.map(testCase=>scoreIntelligenceCase(testCase,predictions[testCase.id]??{outcomes:[]}));
const metrics=aggregateIntelligenceScores(scores);
const gate=evaluateBudgets(metrics,{
  minimumEvidencePrecision:Number(process.env.AI_EVAL_MIN_EVIDENCE_PRECISION??.9),
  maximumHallucinations:Number(process.env.AI_EVAL_MAX_HALLUCINATIONS??0),
  maximumContradictionMisses:Number(process.env.AI_EVAL_MAX_CONTRADICTION_MISSES??0),
  maximumP95LatencyMs:Number(process.env.AI_EVAL_MAX_P95_LATENCY_MS??45_000),
  maximumAverageCostUsd:Number(process.env.AI_EVAL_MAX_AVERAGE_COST_USD??.1),
});
console.log(JSON.stringify({datasetVersion:dataset.datasetVersion,model:process.argv.includes("--live")?intelligenceModel():"fixture-or-file",promptVersion:MEETING_INTELLIGENCE_PROMPT.version,metrics,gate,cases:scores},null,2));
if(process.argv.includes("--record")){
  if(!process.env.DATABASE_URL)throw new Error("DATABASE_URL is required with --record.");
  const {default:postgres}=await import("postgres");const sql=postgres(process.env.DATABASE_URL,{max:1});
  try{await sql`INSERT INTO intelligence_evaluation_runs(dataset_version,model,prompt_id,prompt_version,metrics,budgets,passed) VALUES(${dataset.datasetVersion},${process.argv.includes("--live")?intelligenceModel():"fixture-or-file"},${MEETING_INTELLIGENCE_PROMPT.id},${MEETING_INTELLIGENCE_PROMPT.version},${sql.json(metrics)},${sql.json({minimumEvidencePrecision:Number(process.env.AI_EVAL_MIN_EVIDENCE_PRECISION??.9),maximumHallucinations:Number(process.env.AI_EVAL_MAX_HALLUCINATIONS??0),maximumContradictionMisses:Number(process.env.AI_EVAL_MAX_CONTRADICTION_MISSES??0),maximumP95LatencyMs:Number(process.env.AI_EVAL_MAX_P95_LATENCY_MS??45_000),maximumAverageCostUsd:Number(process.env.AI_EVAL_MAX_AVERAGE_COST_USD??.1)})},${gate.passed})`;}finally{await sql.end()}
}
if(!gate.passed)process.exitCode=1;
