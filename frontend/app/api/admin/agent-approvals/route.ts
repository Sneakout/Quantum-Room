import { NextResponse } from "next/server";
import { z } from "zod";
import { decideAgentApproval, expireAgentApprovals, setAgentEmergencyStop } from "@/lib/agent-approvals";
import { getDatabase } from "@/lib/db";
import { getSession } from "@/lib/session";

async function admin() {
  const session = await getSession();
  return session && ["owner", "admin"].includes(session.role) ? session : null;
}

export async function GET() {
  const s = await admin();
  if (!s) return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
  await expireAgentApprovals(s.organizationId);
  const sql = getDatabase();
  const [control, requests, policies, agents, tools] = await Promise.all([
    sql`SELECT emergency_stopped AS "emergencyStopped",stopped_at AS "stoppedAt",stop_reason AS "stopReason" FROM organization_agent_controls WHERE organization_id=${s.organizationId}`,
    sql`SELECT ar.id,ar.status,ar.risk_level AS "riskLevel",ar.reversibility,ar.title,ar.summary,ar.input_snapshot AS "inputSnapshot",ar.requested_at AS "requestedAt",ar.expires_at AS "expiresAt",ar.decided_at AS "decidedAt",ar.decision_reason AS "decisionReason",a.name AS "agentName",t.name AS "toolName",r.id AS "runId",u.name AS "decidedBy" FROM agent_approval_requests ar JOIN agent_runs r ON r.id=ar.run_id JOIN organization_agent_configs c ON c.id=r.config_id JOIN agent_definitions a ON a.id=c.agent_definition_id JOIN agent_execution_steps st ON st.id=ar.step_id JOIN agent_tools t ON t.id=st.tool_id LEFT JOIN users u ON u.id=ar.decided_by WHERE ar.organization_id=${s.organizationId} ORDER BY CASE WHEN ar.status='pending' THEN 0 ELSE 1 END,ar.created_at DESC LIMIT 200`,
    sql`SELECT p.id,p.name,p.description,p.agent_definition_id AS "agentDefinitionId",p.tool_id AS "toolId",p.risk_level AS "riskLevel",p.reversibility,p.decision,p.approver_roles AS "approverRoles",p.approval_ttl_minutes AS "approvalTtlMinutes",p.priority,p.active FROM agent_approval_policies p WHERE p.organization_id=${s.organizationId} ORDER BY p.priority,p.name`,
    sql`SELECT id,name FROM agent_definitions WHERE status='active' ORDER BY name`,
    sql`SELECT id,name,risk_level AS "riskLevel",reversibility FROM agent_tools WHERE enabled ORDER BY name`,
  ]);
  return NextResponse.json({ control: control[0] ?? { emergencyStopped: false }, requests, policies, agents, tools });
}

const body = z.discriminatedUnion("action", [
  z.object({ action: z.enum(["approve", "reject"]), requestId: z.string().uuid(), reason: z.string().trim().max(1000).default("") }),
  z.object({ action: z.literal("revise"), requestId: z.string().uuid(), reason: z.string().trim().max(1000).default(""), instructions: z.string().trim().max(2000), revisedInput: z.record(z.string(), z.unknown()) }),
  z.object({ action: z.literal("emergency"), stopped: z.boolean(), reason: z.string().trim().max(1000) }),
  z.object({ action: z.literal("policy"), id: z.string().uuid().optional(), name: z.string().trim().min(2).max(100), description: z.string().trim().max(500), agentDefinitionId: z.string().uuid().nullable(), toolId: z.string().uuid().nullable(), riskLevel: z.enum(["read", "draft", "write", "sensitive"]).nullable(), reversibility: z.enum(["reversible", "irreversible", "not_applicable"]).nullable(), decision: z.enum(["require_human", "auto_approve", "deny"]), approverRoles: z.array(z.enum(["owner", "admin", "department_admin", "host"])).min(1), approvalTtlMinutes: z.number().int().min(5).max(10080), priority: z.number().int().min(1).max(10000), active: z.boolean() }),
  z.object({ action: z.literal("delete_policy"), id: z.string().uuid() }),
]);

export async function POST(request: Request) {
  const s = await admin();
  if (!s) return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
  const parsed = body.safeParse(await request.json());
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid request." }, { status: 400 });
  const d = parsed.data, sql = getDatabase();
  try {
    if (d.action === "approve" || d.action === "reject") {
      await decideAgentApproval({ organizationId: s.organizationId, requestId: d.requestId, userId: s.userId, role: s.role, decision: d.action, reason: d.reason });
    } else if (d.action === "revise") {
      await decideAgentApproval({ organizationId: s.organizationId, requestId: d.requestId, userId: s.userId, role: s.role, decision: d.action, reason: d.reason, revisedInput: d.revisedInput, instructions: d.instructions });
    } else if (d.action === "emergency") {
      await setAgentEmergencyStop({ organizationId: s.organizationId, userId: s.userId, stopped: d.stopped, reason: d.reason });
    } else if (d.action === "delete_policy") {
      await sql`DELETE FROM agent_approval_policies WHERE id=${d.id} AND organization_id=${s.organizationId}`;
    } else if (d.action === "policy") {
      await sql`INSERT INTO agent_approval_policies(id,organization_id,name,description,agent_definition_id,tool_id,risk_level,reversibility,decision,approver_roles,approval_ttl_minutes,priority,active,created_by)
        VALUES(${d.id ?? crypto.randomUUID()},${s.organizationId},${d.name},${d.description},${d.agentDefinitionId},${d.toolId},${d.riskLevel},${d.reversibility},${d.decision},${d.approverRoles},${d.approvalTtlMinutes},${d.priority},${d.active},${s.userId})
        ON CONFLICT(id) DO UPDATE SET name=excluded.name,description=excluded.description,agent_definition_id=excluded.agent_definition_id,tool_id=excluded.tool_id,risk_level=excluded.risk_level,reversibility=excluded.reversibility,decision=excluded.decision,approver_roles=excluded.approver_roles,approval_ttl_minutes=excluded.approval_ttl_minutes,priority=excluded.priority,active=excluded.active,updated_at=now()
        WHERE agent_approval_policies.organization_id=${s.organizationId}`;
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Approval request failed." }, { status: 400 });
  }
}
