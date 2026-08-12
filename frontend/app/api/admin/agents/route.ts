import { NextResponse } from "next/server";
import { z } from "zod";
import { createManualAgentRun, processAgentRun } from "@/lib/agent-runtime";
import { getDatabase } from "@/lib/db";
import { getSession } from "@/lib/session";
async function admin() {
  const s = await getSession();
  return s && ["owner", "admin"].includes(s.role) ? s : null;
}
export async function GET() {
  const s = await admin();
  if (!s)
    return NextResponse.json(
      { error: "Administrator access required." },
      { status: 403 },
    );
  const sql = getDatabase();
  const [configs, tools, permissions, triggers, runs, artifacts, connections] = await Promise.all([
    sql`SELECT c.id,c.enabled,c.display_name AS "displayName",c.settings,c.max_attempts AS "maxAttempts",c.timeout_seconds AS "timeoutSeconds",c.concurrency_limit AS "concurrencyLimit",a.key,a.name,a.description,a.purpose,a.version FROM organization_agent_configs c JOIN agent_definitions a ON a.id=c.agent_definition_id WHERE c.organization_id=${s.organizationId} ORDER BY a.name`,
    sql`SELECT id,key,name,description,risk_level AS "riskLevel",requires_approval AS "requiresApproval",enabled FROM agent_tools ORDER BY risk_level,name`,
    sql`SELECT p.config_id AS "configId",p.tool_id AS "toolId",p.allowed,p.constraints FROM organization_agent_tool_permissions p JOIN organization_agent_configs c ON c.id=p.config_id WHERE c.organization_id=${s.organizationId}`,
    sql`SELECT t.id,t.config_id AS "configId",t.trigger_type AS "triggerType",t.event_key AS "eventKey",t.schedule_minutes AS "scheduleMinutes",t.enabled,t.last_fired_at AS "lastFiredAt" FROM agent_triggers t JOIN organization_agent_configs c ON c.id=t.config_id WHERE c.organization_id=${s.organizationId} ORDER BY t.created_at`,
    sql`SELECT r.id,r.config_id AS "configId",a.name AS "agentName",r.trigger_type AS "triggerType",r.trigger_key AS "triggerKey",r.status,r.attempt,r.max_attempts AS "maxAttempts",r.last_error AS "lastError",r.created_at AS "createdAt",r.completed_at AS "completedAt",p.goal,COALESCE(jsonb_agg(jsonb_build_object('id',st.id,'order',st.step_order,'title',st.title,'status',st.status,'attempt',st.attempt,'output',st.output,'error',st.error) ORDER BY st.step_order) FILTER(WHERE st.id IS NOT NULL),'[]') AS steps FROM agent_runs r JOIN organization_agent_configs c ON c.id=r.config_id JOIN agent_definitions a ON a.id=c.agent_definition_id LEFT JOIN agent_plans p ON p.run_id=r.id LEFT JOIN agent_execution_steps st ON st.plan_id=p.id WHERE r.organization_id=${s.organizationId} GROUP BY r.id,a.name,p.id ORDER BY r.created_at DESC LIMIT 100`,
    sql`SELECT id,run_id AS "runId",artifact_type AS "artifactType",title,authority_status AS "authorityStatus",evidence_count AS "evidenceCount",created_at AS "createdAt" FROM agent_artifacts WHERE organization_id=${s.organizationId} ORDER BY created_at DESC LIMIT 100`,
    sql`SELECT provider,status FROM integration_connections WHERE organization_id=${s.organizationId} AND provider IN ('jira','linear')`,
  ]);
  return NextResponse.json({ configs, tools, permissions, triggers, runs, artifacts, connections });
}
const body = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("config"),
    configId: z.string().uuid(),
    enabled: z.boolean(),
    displayName: z.string().trim().max(100).nullable(),
    maxAttempts: z.number().int().min(1).max(10),
    timeoutSeconds: z.number().int().min(5).max(900),
    concurrencyLimit: z.number().int().min(1).max(20),
  }),
  z.object({
    action: z.literal("permission"),
    configId: z.string().uuid(),
    toolId: z.string().uuid(),
    allowed: z.boolean(),
  }),
  z.object({
    action: z.literal("trigger"),
    triggerId: z.string().uuid(),
    enabled: z.boolean(),
  }),
  z.object({
    action: z.literal("manual"),
    configId: z.string().uuid(),
    payload: z.record(z.string(), z.unknown()),
  }),
  z.object({
    action: z.literal("run"),
    runId: z.string().uuid(),
    operation: z.enum(["retry", "cancel", "process"]),
  }),
]);
export async function POST(request: Request) {
  const s = await admin();
  if (!s)
    return NextResponse.json(
      { error: "Administrator access required." },
      { status: 403 },
    );
  const p = body.safeParse(await request.json());
  if (!p.success)
    return NextResponse.json(
      { error: p.error.issues[0]?.message || "Invalid agent request." },
      { status: 400 },
    );
  const sql = getDatabase(),
    d = p.data;
  try {
    if ("configId" in d) {
      const [owned] =
        await sql`SELECT id FROM organization_agent_configs WHERE id=${d.configId} AND organization_id=${s.organizationId}`;
      if (!owned) throw new Error("Agent configuration was not found.");
    }
    if (d.action === "config") {
      await sql`UPDATE organization_agent_configs SET enabled=${d.enabled},display_name=${d.displayName},max_attempts=${d.maxAttempts},timeout_seconds=${d.timeoutSeconds},concurrency_limit=${d.concurrencyLimit},updated_by=${s.userId},updated_at=now() WHERE id=${d.configId}`;
      return NextResponse.json({ ok: true });
    }
    if (d.action === "permission") {
      const [tool] =
        await sql`SELECT t.id,t.requires_approval FROM agent_tools t JOIN agent_definition_tools dt ON dt.tool_id=t.id JOIN organization_agent_configs c ON c.agent_definition_id=dt.agent_definition_id WHERE c.id=${d.configId} AND t.id=${d.toolId}`;
      if (!tool)
        throw new Error("Tool is not available to this agent definition.");
      await sql`INSERT INTO organization_agent_tool_permissions(config_id,tool_id,allowed,updated_by) VALUES(${d.configId},${d.toolId},${d.allowed},${s.userId}) ON CONFLICT(config_id,tool_id) DO UPDATE SET allowed=excluded.allowed,updated_by=excluded.updated_by,updated_at=now()`;
      return NextResponse.json({ ok: true });
    }
    if (d.action === "trigger") {
      await sql`UPDATE agent_triggers t SET enabled=${d.enabled} FROM organization_agent_configs c WHERE t.id=${d.triggerId} AND c.id=t.config_id AND c.organization_id=${s.organizationId}`;
      return NextResponse.json({ ok: true });
    }
    if (d.action === "manual") {
      const runId = await createManualAgentRun({
        organizationId: s.organizationId,
        configId: d.configId,
        userId: s.userId,
        payload: JSON.parse(JSON.stringify(d.payload)),
      });
      return NextResponse.json({ runId });
    }
    const [run] =
      await sql`SELECT id FROM agent_runs WHERE id=${d.runId} AND organization_id=${s.organizationId}`;
    if (!run) throw new Error("Agent run was not found.");
    if (d.operation === "cancel") {
      await sql`UPDATE agent_runs SET status='cancelled',completed_at=now() WHERE id=${d.runId} AND status NOT IN ('completed','failed','cancelled')`;
      return NextResponse.json({ ok: true });
    }
    if (d.operation === "retry") {
      await sql`UPDATE agent_runs SET status='queued',available_at=now(),last_error=NULL WHERE id=${d.runId} AND status IN ('failed','retry_wait')`;
      return NextResponse.json({ ok: true });
    }
    return NextResponse.json(await processAgentRun(d.runId));
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Agent request failed." },
      { status: 400 },
    );
  }
}
