import "server-only";
import { getDatabase } from "@/lib/db";
import { recordAgentActivity } from "@/lib/agent-audit";
import {
  defaultApprovalDecision,
  selectApprovalPolicy,
  type ApprovalDecision,
  type ApprovalPolicy,
  type Reversibility,
  type RiskLevel,
} from "@/lib/agent-approval-policy";
import { pilotAgentDecision, type PilotAgentMode } from "@/lib/pilot-safety";
const json = (value: unknown) => JSON.parse(JSON.stringify(value));

export async function isAgentEmergencyStopped(organizationId: string) {
  const sql = getDatabase();
  const [control] = await sql<Array<{ stopped: boolean }>>`
    SELECT emergency_stopped AS stopped FROM organization_agent_controls
    WHERE organization_id=${organizationId}`;
  return control?.stopped ?? false;
}

export async function expireAgentApprovals(organizationId?: string) {
  const sql = getDatabase();
  const expired = await sql<Array<{ id: string; runId: string; stepId: string; organizationId: string }>>`
    UPDATE agent_approval_requests SET status='expired',decided_at=now(),decision_reason='Approval expired.'
    WHERE status='pending' AND expires_at<=now()
      AND (${organizationId ?? null}::uuid IS NULL OR organization_id=${organizationId ?? null})
    RETURNING id,run_id AS "runId",step_id AS "stepId",organization_id AS "organizationId"`;
  for (const item of expired) {
    await sql`UPDATE agent_runs SET status='cancelled',completed_at=now(),last_error='Approval expired.' WHERE id=${item.runId} AND status='approval_required'`;
    await sql`INSERT INTO agent_approval_events(organization_id,request_id,run_id,event_type,details)
      SELECT organization_id,id,run_id,'approval.expired',${sql.json({ stepId: item.stepId })} FROM agent_approval_requests WHERE id=${item.id}`;
    await recordAgentActivity({organizationId:item.organizationId,runId:item.runId,stepId:item.stepId,actorType:"system",eventType:"approval.expired",summary:"Approval expired and the run was cancelled",details:{requestId:item.id}});
  }
  return expired.length;
}

type StepForApproval = {
  id: string; runId: string; organizationId: string; agentDefinitionId: string;
  toolId: string; title: string; input: Record<string, unknown>;
  riskLevel: RiskLevel; reversibility: Reversibility; toolRequiresApproval: boolean;
};

export async function authorizeAgentStep(step: StepForApproval) {
  const sql = getDatabase();
  if (await isAgentEmergencyStopped(step.organizationId)) return { state: "stopped" as const };
  const [pilot] = await sql<Array<{ status: "setup"|"active"|"paused"|"completed"; mode: PilotAgentMode }>>`
    SELECT status::text,agent_mode::text AS mode FROM organization_pilot_settings
    WHERE organization_id=${step.organizationId}`;
  const pilotDecision = pilot ? pilotAgentDecision({status:pilot.status,mode:pilot.mode,riskLevel:step.riskLevel}) : "policy";
  if (pilotDecision === "deny") {
    await recordAgentActivity({organizationId:step.organizationId,runId:step.runId,stepId:step.id,actorType:"system",eventType:"pilot.action_blocked",summary:"Pilot safety blocked a state-changing action",details:{riskLevel:step.riskLevel,mode:pilot?.mode,status:pilot?.status}});
    return { state: "denied" as const };
  }
  const [existing] = await sql<Array<{ id: string; status: string; expiresAt: Date }>>`
    SELECT id,status,expires_at AS "expiresAt" FROM agent_approval_requests
    WHERE step_id=${step.id} ORDER BY created_at DESC LIMIT 1`;
  if (existing?.status === "approved" || existing?.status === "auto_approved")
    return { state: "approved" as const, requestId: existing.id };
  if (existing?.status === "pending" && existing.expiresAt > new Date())
    return { state: "pending" as const, requestId: existing.id };

  const policies = await sql<ApprovalPolicy[]>`
    SELECT id,agent_definition_id AS "agentDefinitionId",tool_id AS "toolId",risk_level AS "riskLevel",
      reversibility,decision,approval_ttl_minutes AS "approvalTtlMinutes",priority
    FROM agent_approval_policies WHERE organization_id=${step.organizationId} AND active`;
  const policy = selectApprovalPolicy(policies, step);
  const decision: ApprovalDecision = pilotDecision === "require_human" ? "require_human" : policy?.decision ?? defaultApprovalDecision(step);
  const ttl = policy?.approvalTtlMinutes ?? 60;
  const status = decision === "auto_approve" ? "auto_approved" : decision === "deny" ? "denied_by_policy" : "pending";
  const expiresAt = new Date(Date.now() + ttl * 60_000);
  const evidence = await sql`SELECT id,evidence_type AS "type",source_entity_type AS "sourceType",source_entity_id AS "sourceId",label,source_url AS "sourceUrl" FROM agent_evidence_items WHERE run_id=${step.runId} ORDER BY created_at LIMIT 100`;
  const [request] = await sql<Array<{ id: string }>>`
    INSERT INTO agent_approval_requests(organization_id,run_id,step_id,policy_id,status,risk_level,reversibility,title,summary,input_snapshot,context_snapshot,expires_at,decided_at,decision_reason)
    VALUES(${step.organizationId},${step.runId},${step.id},${policy?.id ?? null},${status},${step.riskLevel},${step.reversibility},${step.title},${`Agent requests permission to ${step.title.toLowerCase()}.`},${sql.json(json(step.input))},${sql.json(json({ agentDefinitionId: step.agentDefinitionId, toolId: step.toolId, evidence }))},${expiresAt},${status === "pending" ? null : new Date()},${status === "auto_approved" ? "Approved by policy." : status === "denied_by_policy" ? "Denied by policy." : null})
    RETURNING id`;
  await sql`INSERT INTO agent_approval_events(organization_id,request_id,run_id,event_type,details)
    VALUES(${step.organizationId},${request.id},${step.runId},${`approval.${status}`},${sql.json({ policyId: policy?.id ?? null, riskLevel: step.riskLevel })})`;
  await recordAgentActivity({organizationId:step.organizationId,runId:step.runId,stepId:step.id,actorType:"system",eventType:`approval.${status}`,summary:status==="pending"?"Human approval requested":status==="auto_approved"?"Action approved automatically by policy":"Action denied by policy",details:{requestId:request.id,policyId:policy?.id??null,riskLevel:step.riskLevel,reversibility:step.reversibility}});
  if (status === "denied_by_policy") return { state: "denied" as const, requestId: request.id };
  if (status === "pending") return { state: "pending" as const, requestId: request.id };
  return { state: "approved" as const, requestId: request.id };
}

export async function decideAgentApproval(input: {
  organizationId: string; requestId: string; userId: string; role: string;
  decision: "approve" | "reject" | "revise"; reason: string;
  revisedInput?: Record<string, unknown>; instructions?: string;
}) {
  const sql = getDatabase();
  await expireAgentApprovals(input.organizationId);
  const [request] = await sql<Array<{ id: string; runId: string; stepId: string; policyId: string | null; status: string; inputSnapshot: Record<string, unknown>; riskLevel: RiskLevel; reversibility: Reversibility; title: string }>>`
    SELECT id,run_id AS "runId",step_id AS "stepId",policy_id AS "policyId",status,input_snapshot AS "inputSnapshot",risk_level AS "riskLevel",reversibility,title
    FROM agent_approval_requests WHERE id=${input.requestId} AND organization_id=${input.organizationId}`;
  if (!request || request.status !== "pending") throw new Error("This approval is no longer pending.");
  if (request.policyId) {
    const [policy] = await sql<Array<{ roles: string[] }>>`SELECT approver_roles AS roles FROM agent_approval_policies WHERE id=${request.policyId}`;
    if (policy && !policy.roles.includes(input.role)) throw new Error("Your role cannot approve this action.");
  } else if (!["owner", "admin"].includes(input.role)) throw new Error("Administrator approval is required.");

  if (input.decision === "approve") {
    await sql`UPDATE agent_approval_requests SET status='approved',decided_by=${input.userId},decided_at=now(),decision_reason=${input.reason || "Approved."} WHERE id=${request.id}`;
    await sql`UPDATE agent_execution_steps SET status='pending' WHERE id=${request.stepId}`;
    await sql`UPDATE agent_authority_evaluations SET status='authorized',reason=reason||' Human approval granted by an authorized approver.',evaluated_at=now() WHERE step_id=${request.stepId}`;
    await sql`UPDATE agent_runs SET status='ready',available_at=now(),last_error=NULL WHERE id=${request.runId}`;
  } else if (input.decision === "reject") {
    await sql`UPDATE agent_approval_requests SET status='rejected',decided_by=${input.userId},decided_at=now(),decision_reason=${input.reason || "Rejected."} WHERE id=${request.id}`;
    await sql`UPDATE agent_execution_steps SET status='skipped',error=${input.reason || "Rejected by approver."},completed_at=now() WHERE id=${request.stepId}`;
    await sql`UPDATE agent_authority_evaluations SET status='denied',reason=reason||' Human approval was rejected.',evaluated_at=now() WHERE step_id=${request.stepId}`;
    await sql`UPDATE agent_plans SET status='cancelled' WHERE run_id=${request.runId}`;
    await sql`UPDATE agent_runs SET status='cancelled',completed_at=now(),last_error=${input.reason || "Rejected by approver."} WHERE id=${request.runId}`;
  } else {
    if (!input.revisedInput) throw new Error("Revised input is required.");
    const [policy] = request.policyId ? await sql<Array<{ ttl: number }>>`SELECT approval_ttl_minutes AS ttl FROM agent_approval_policies WHERE id=${request.policyId}` : [{ ttl: 60 }];
    await sql`UPDATE agent_approval_requests SET status='revised',decided_by=${input.userId},decided_at=now(),decision_reason=${input.reason || "Revised and resubmitted."} WHERE id=${request.id}`;
    await sql`INSERT INTO agent_approval_revisions(request_id,step_id,revised_by,before_input,after_input,instructions) VALUES(${request.id},${request.stepId},${input.userId},${sql.json(json(request.inputSnapshot))},${sql.json(json(input.revisedInput))},${input.instructions || input.reason || "Revised by approver."})`;
    await sql`UPDATE agent_execution_steps SET input=${sql.json(json(input.revisedInput))},status='approval_required' WHERE id=${request.stepId}`;
    await sql`INSERT INTO agent_approval_requests(organization_id,run_id,step_id,policy_id,status,risk_level,reversibility,title,summary,input_snapshot,context_snapshot,expires_at,previous_request_id)
      VALUES(${input.organizationId},${request.runId},${request.stepId},${request.policyId},'pending',${request.riskLevel},${request.reversibility},${request.title},'Revised action requires fresh approval.',${sql.json(json(input.revisedInput))},${sql.json({ revisedBy: input.userId })},${new Date(Date.now() + (policy?.ttl ?? 60) * 60_000)},${request.id})`;
    await sql`UPDATE agent_runs SET status='approval_required' WHERE id=${request.runId}`;
  }
  await sql`INSERT INTO agent_approval_events(organization_id,request_id,run_id,actor_user_id,event_type,details)
    VALUES(${input.organizationId},${request.id},${request.runId},${input.userId},${`approval.${input.decision}`},${sql.json({ reason: input.reason })})`;
  await recordAgentActivity({organizationId:input.organizationId,runId:request.runId,stepId:request.stepId,actorType:"approver",actorUserId:input.userId,eventType:`approval.${input.decision}`,summary:`Agent action ${input.decision === "revise" ? "revised and resubmitted" : `${input.decision}d`}`,details:{requestId:request.id,reason:input.reason}});
}

export async function setAgentEmergencyStop(input: { organizationId: string; userId: string; stopped: boolean; reason: string }) {
  const sql = getDatabase();
  await sql`INSERT INTO organization_agent_controls(organization_id,emergency_stopped,stopped_at,stopped_by,stop_reason,restored_at,restored_by)
    VALUES(${input.organizationId},${input.stopped},${input.stopped ? new Date() : null},${input.stopped ? input.userId : null},${input.stopped ? input.reason : null},${input.stopped ? null : new Date()},${input.stopped ? null : input.userId})
    ON CONFLICT(organization_id) DO UPDATE SET emergency_stopped=excluded.emergency_stopped,stopped_at=excluded.stopped_at,stopped_by=excluded.stopped_by,stop_reason=excluded.stop_reason,restored_at=excluded.restored_at,restored_by=excluded.restored_by,updated_at=now()`;
  if (input.stopped) {
    await sql`UPDATE agent_runs SET status='cancelled',completed_at=now(),last_error='Emergency agent shutdown.' WHERE organization_id=${input.organizationId} AND status NOT IN ('completed','failed','cancelled')`;
    await sql`UPDATE agent_approval_requests SET status='cancelled',decided_at=now(),decision_reason='Emergency agent shutdown.' WHERE organization_id=${input.organizationId} AND status='pending'`;
  }
  await sql`INSERT INTO agent_approval_events(organization_id,actor_user_id,event_type,details) VALUES(${input.organizationId},${input.userId},${input.stopped ? "agents.emergency_stopped" : "agents.emergency_restored"},${sql.json({ reason: input.reason })})`;
  await recordAgentActivity({organizationId:input.organizationId,actorType:"user",actorUserId:input.userId,eventType:input.stopped?"agents.emergency_stopped":"agents.emergency_restored",summary:input.stopped?"All organization agents were stopped":"Organization agents were restored",details:{reason:input.reason}});
}
