import { NextResponse } from "next/server";
import { getDatabase } from "@/lib/db";
import { getSession } from "@/lib/session";
export async function GET(request:Request){
 const s=await getSession();if(!s||!["owner","admin"].includes(s.role))return NextResponse.json({error:"Administrator access required."},{status:403});
 const sql=getDatabase(),runId=new URL(request.url).searchParams.get("runId");
 const runs=await sql`SELECT r.id,a.name AS "agentName",r.status,r.trigger_type AS "triggerType",r.context_manifest AS "contextManifest",r.created_at AS "createdAt",r.completed_at AS "completedAt",u.name AS "requestedBy",(SELECT count(*)::int FROM agent_evidence_items e WHERE e.run_id=r.id) AS "evidenceCount",(SELECT count(*)::int FROM agent_tool_audit_records ta WHERE ta.run_id=r.id) AS "toolCallCount" FROM agent_runs r JOIN organization_agent_configs c ON c.id=r.config_id JOIN agent_definitions a ON a.id=c.agent_definition_id LEFT JOIN users u ON u.id=r.requested_by WHERE r.organization_id=${s.organizationId} ORDER BY r.created_at DESC LIMIT 100`;
 if(!runId)return NextResponse.json({runs});
 const [owned]=await sql`SELECT id FROM agent_runs WHERE id=${runId} AND organization_id=${s.organizationId}`;if(!owned)return NextResponse.json({error:"Agent run not found."},{status:404});
 const [timeline,evidence,toolAudits,authority,externalObjects,artifacts]=await Promise.all([
  sql`SELECT e.id,e.event_type AS "eventType",e.actor_type AS "actorType",e.summary,e.details,e.created_at AS "createdAt",u.name AS actor FROM agent_activity_events e LEFT JOIN users u ON u.id=e.actor_user_id WHERE e.run_id=${runId} ORDER BY e.created_at,e.id`,
  sql`SELECT id,step_id AS "stepId",evidence_type AS "evidenceType",source_entity_type AS "sourceEntityType",source_entity_id AS "sourceEntityId",label,explanation,source_url AS "sourceUrl",data,created_at AS "createdAt" FROM agent_evidence_items WHERE run_id=${runId} ORDER BY created_at`,
  sql`SELECT ta.id,st.title,t.name AS "toolName",ta.context_manifest AS "contextManifest",ta.sanitized_input AS "sanitizedInput",ta.sanitized_output AS "sanitizedOutput",ta.error,ta.started_at AS "startedAt",ta.completed_at AS "completedAt",actor.name AS "actor",approver.name AS "approvingUser" FROM agent_tool_audit_records ta JOIN agent_execution_steps st ON st.id=ta.step_id JOIN agent_tools t ON t.id=ta.tool_id LEFT JOIN users actor ON actor.id=ta.actor_user_id LEFT JOIN users approver ON approver.id=ta.approving_user_id WHERE ta.run_id=${runId} ORDER BY ta.started_at`,
  sql`SELECT ae.id,st.title,ae.status,ae.reason,ae.evaluation_context AS "evaluationContext",u.name AS subject,ae.evaluated_at AS "evaluatedAt" FROM agent_authority_evaluations ae LEFT JOIN agent_execution_steps st ON st.id=ae.step_id LEFT JOIN users u ON u.id=ae.subject_user_id WHERE ae.run_id=${runId} ORDER BY ae.evaluated_at`,
  sql`SELECT id,provider,object_type AS "objectType",external_id AS "externalId",display_name AS "displayName",external_url AS "externalUrl",relationship,created_at AS "createdAt" FROM agent_external_objects WHERE run_id=${runId} ORDER BY created_at`,
  sql`SELECT id,title,artifact_type AS "artifactType",content,authority_status AS "authorityStatus",evidence_count AS "evidenceCount" FROM agent_artifacts WHERE run_id=${runId} ORDER BY created_at DESC`
 ]);
 return NextResponse.json({runs,timeline,evidence,toolAudits,authority,externalObjects,artifacts});
}
