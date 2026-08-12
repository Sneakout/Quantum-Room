import "server-only";
import { createHash } from "node:crypto";
import { getDatabase } from "@/lib/db";
import { sanitizeAgentData } from "@/lib/agent-audit-core";
export { sanitizeAgentData } from "@/lib/agent-audit-core";

const json = (value: unknown) => JSON.parse(JSON.stringify(sanitizeAgentData(value)));

export async function recordAgentActivity(input:{organizationId:string;runId?:string;stepId?:string;actorType:"user"|"agent"|"system"|"approver";actorUserId?:string;eventType:string;summary:string;details?:unknown}) {
  const sql=getDatabase();
  await sql`INSERT INTO agent_activity_events(organization_id,run_id,step_id,actor_type,actor_user_id,event_type,summary,details) VALUES(${input.organizationId},${input.runId??null},${input.stepId??null},${input.actorType},${input.actorUserId??null},${input.eventType},${input.summary},${sql.json(json(input.details??{}))})`;
}

export async function evaluateAgentStepAuthority(input:{organizationId:string;runId:string;stepId:string;actorUserId?:string;meetingId?:string;riskLevel:string;requiresApproval:boolean}) {
  const sql=getDatabase();
  let status:"authorized"|"not_required"|"review_required"="not_required",reason="This read-only or draft action does not change organizational state.",matchedPolicyId:null|string=null;
  if (input.requiresApproval || ["write","sensitive"].includes(input.riskLevel)) { status="review_required"; reason="This action requires approval before authority is granted."; }
  const [approval]=await sql<Array<{status:string;name:string|null}>>`SELECT ar.status,u.name FROM agent_approval_requests ar LEFT JOIN users u ON u.id=ar.decided_by WHERE ar.step_id=${input.stepId} ORDER BY ar.created_at DESC LIMIT 1`;
  if(approval?.status==="approved"){status="authorized";reason=`Human approval was granted${approval.name?` by ${approval.name}`:""}.`;}
  if (input.meetingId) {
    const [evaluation]=await sql<Array<{id:string;status:string;reason:string}>>`SELECT e.id,e.status,e.reason FROM meeting_authority_evaluations e WHERE e.meeting_id=${input.meetingId} ORDER BY e.evaluated_at DESC LIMIT 1`;
    if (evaluation) { matchedPolicyId=evaluation.id; reason=`Meeting authority context: ${evaluation.reason}`; }
  }
  const [saved]=await sql<Array<{id:string}>>`INSERT INTO agent_authority_evaluations(organization_id,run_id,step_id,status,subject_user_id,reason,evaluation_context) VALUES(${input.organizationId},${input.runId},${input.stepId},${status},${input.actorUserId??null},${reason},${sql.json({meetingId:input.meetingId??null,riskLevel:input.riskLevel,meetingEvaluationId:matchedPolicyId})}) ON CONFLICT(step_id) DO UPDATE SET status=excluded.status,reason=excluded.reason,evaluation_context=excluded.evaluation_context,evaluated_at=now() RETURNING id`;
  return {id:saved.id,status,reason};
}

export async function recordToolAuditStart(input:{organizationId:string;runId:string;stepId:string;toolId:string;actorUserId?:string;authorityEvaluationId:string;contextManifest:unknown;toolInput:unknown}) {
  const sql=getDatabase();
  const [approval]=await sql<Array<{userId:string|null}>>`SELECT decided_by AS "userId" FROM agent_approval_requests WHERE step_id=${input.stepId} AND status='approved' ORDER BY decided_at DESC LIMIT 1`;
  const [record]=await sql<Array<{id:string}>>`INSERT INTO agent_tool_audit_records(organization_id,run_id,step_id,tool_id,actor_user_id,approving_user_id,authority_evaluation_id,context_manifest,sanitized_input) VALUES(${input.organizationId},${input.runId},${input.stepId},${input.toolId},${input.actorUserId??null},${approval?.userId??null},${input.authorityEvaluationId},${sql.json(json(input.contextManifest))},${sql.json(json(input.toolInput))}) RETURNING id`;
  return record.id;
}

export async function recordToolAuditFinish(input:{auditId:string;organizationId:string;runId:string;stepId:string;output?:unknown;error?:string}) {
  const sql=getDatabase(),clean=json(input.output??null);
  await sql`UPDATE agent_tool_audit_records SET sanitized_output=${sql.json(clean)},error=${input.error??null},completed_at=now() WHERE id=${input.auditId}`;
  if (input.output && typeof input.output === "object") {
    const rows=Array.isArray(input.output)?input.output:[input.output];
    for(const row of rows as Array<Record<string,unknown>>){const externalUrl=String(row.externalUrl??row.url??""),externalId=String(row.externalId??row.id??""),provider=String(row.provider??"");if(provider&&(externalUrl||externalId))await sql`INSERT INTO agent_external_objects(organization_id,run_id,step_id,provider,object_type,external_id,display_name,external_url,relationship,metadata) VALUES(${input.organizationId},${input.runId},${input.stepId},${provider},${String(row.objectType??"work_item")},${externalId||null},${String(row.title??row.displayName??externalId??"External object")},${externalUrl||null},${String(row.relationship??"referenced")},${sql.json(json(row))}) ON CONFLICT(organization_id,provider,object_type,external_id) DO UPDATE SET external_url=excluded.external_url,metadata=excluded.metadata`}
  }
}

export async function captureStepEvidence(input:{organizationId:string;runId:string;stepId:string;meetingId?:string;toolKey:string;toolInput:Record<string,unknown>;output:unknown}) {
  const sql=getDatabase(),items:Array<{type:string;entityType:string;entityId:string|null;label:string;explanation:string;url:string|null;data:unknown}>=[];
  if(input.meetingId)items.push({type:"meeting",entityType:"meeting",entityId:input.meetingId,label:"Meeting context",explanation:"The action was proposed within this authorized meeting.",url:`/meetings/${input.meetingId}`,data:{meetingId:input.meetingId}});
  const rows=Array.isArray(input.output)?input.output:[input.output];
  for(const row of rows){if(!row||typeof row!=="object")continue;const r=row as Record<string,unknown>,id=String(r.id??"")||null;if(id)items.push({type:input.toolKey.includes("decision")?"decision":input.toolKey.includes("action")?"action":input.toolKey.includes("outcome")?"outcome":"tool_result",entityType:input.toolKey,entityId:id,label:String(r.title??r.name??"Tool result"),explanation:"This authorized source contributed to the agent proposal or result.",url:r.meetingId?`/meetings/${String(r.meetingId)}`:null,data:r});}
  if(!items.length)items.push({type:"user_input",entityType:"tool_input",entityId:createHash("sha256").update(JSON.stringify(input.toolInput)).digest("hex"),label:"Authorized tool input",explanation:"The proposal is grounded in the recorded, sanitized tool input.",url:null,data:input.toolInput});
  for(const item of items)await sql`INSERT INTO agent_evidence_items(organization_id,run_id,step_id,evidence_type,source_entity_type,source_entity_id,label,explanation,source_url,data) VALUES(${input.organizationId},${input.runId},${input.stepId},${item.type},${item.entityType},${item.entityId},${item.label},${item.explanation},${item.url},${sql.json(json(item.data))}) ON CONFLICT(step_id,evidence_type,source_entity_type,source_entity_id) DO NOTHING`;
}
