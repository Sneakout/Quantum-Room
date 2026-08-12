import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { getDatabase } from "@/lib/db";
import { createGovernedWorkItems } from "@/lib/agent-execution";
import { getAgentPrincipal, requireAgentMeetingAccess } from "@/lib/agent-access";
import {
  authorizeAgentStep,
  expireAgentApprovals,
  isAgentEmergencyStopped,
} from "@/lib/agent-approvals";
import {
  captureStepEvidence,
  evaluateAgentStepAuthority,
  recordAgentActivity,
  recordToolAuditFinish,
  recordToolAuditStart,
  sanitizeAgentData,
} from "@/lib/agent-audit";
type Run = {
  id: string;
  organizationId: string;
  configId: string;
  input: Record<string, unknown>;
  attempt: number;
  maxAttempts: number;
  agentKey: string;
  timeoutSeconds: number;
  requestedBy?: string;
  agentDefinitionId: string;
};
type PlannedStep = {
  tool: string;
  title: string;
  input: Record<string, unknown>;
};
const json = (v: unknown) => JSON.parse(JSON.stringify(v)),
  hash = (v: string) => createHash("sha256").update(v).digest("hex");
export async function emitAgentEvent(input: {
  organizationId: string;
  eventKey: string;
  payload: Record<string, unknown>;
  actorUserId?: string;
  idempotencyKey: string;
}) {
  if (!input.actorUserId) throw new Error("Agent events require an identified user principal.");
  if (await isAgentEmergencyStopped(input.organizationId)) return [];
  const sql = getDatabase(),
    triggers = await sql<
      Array<{ id: string; configId: string; maxAttempts: number }>
    >`SELECT t.id,c.id AS "configId",c.max_attempts AS "maxAttempts" FROM agent_triggers t JOIN organization_agent_configs c ON c.id=t.config_id WHERE c.organization_id=${input.organizationId} AND c.enabled AND t.enabled AND t.trigger_type='event' AND t.event_key=${input.eventKey}`;
  const ids = [];
  for (const t of triggers) {
    const [run] = await sql<
      Array<{ id: string }>
    >`INSERT INTO agent_runs(organization_id,config_id,trigger_id,requested_by,trigger_type,trigger_key,input,idempotency_key,max_attempts) VALUES(${input.organizationId},${t.configId},${t.id},${input.actorUserId ?? null},'event',${input.eventKey},${sql.json(json(input.payload))},${hash(`${t.configId}:${input.idempotencyKey}`)},${t.maxAttempts}) ON CONFLICT(organization_id,idempotency_key) DO UPDATE SET idempotency_key=excluded.idempotency_key RETURNING id`;
    ids.push(run.id);
    await recordAgentActivity({ organizationId: input.organizationId, runId: run.id, actorType: input.actorUserId ? "user" : "system", actorUserId: input.actorUserId, eventType: "run.created", summary: "Agent run created from an organization event", details: { eventKey: input.eventKey } });
    await sql`UPDATE agent_triggers SET last_fired_at=now() WHERE id=${t.id}`;
  }
  return ids;
}
export async function createManualAgentRun(input: {
  organizationId: string;
  configId: string;
  userId: string;
  payload: Record<string, unknown>;
}) {
  const sql = getDatabase();
  if (await isAgentEmergencyStopped(input.organizationId))
    throw new Error("Agents are paused by the organization emergency stop.");
  const [config] = await sql<
    Array<{ maxAttempts: number }>
  >`SELECT max_attempts AS "maxAttempts" FROM organization_agent_configs WHERE id=${input.configId} AND organization_id=${input.organizationId} AND enabled`;
  if (!config) throw new Error("This agent is not enabled.");
  const nonce = crypto.randomUUID();
  const [run] = await sql<
    Array<{ id: string }>
  >`INSERT INTO agent_runs(organization_id,config_id,requested_by,trigger_type,trigger_key,input,idempotency_key,max_attempts) VALUES(${input.organizationId},${input.configId},${input.userId},'manual','manual',${sql.json(json(input.payload))},${hash(`${input.configId}:${nonce}`)},${config.maxAttempts}) RETURNING id`;
  await recordAgentActivity({organizationId:input.organizationId,runId:run.id,actorType:"user",actorUserId:input.userId,eventType:"run.created",summary:"Manual agent run created",details:{configId:input.configId}});
  return run.id;
}
export async function enqueueScheduledAgentRuns(){const sql=getDatabase(),due=await sql<Array<{id:string;configId:string;organizationId:string;maxAttempts:number;scheduleMinutes:number;principalUserId:string}>>`SELECT t.id,c.id AS "configId",c.organization_id AS "organizationId",c.max_attempts AS "maxAttempts",t.schedule_minutes AS "scheduleMinutes",c.settings->>'principalUserId' AS "principalUserId" FROM agent_triggers t JOIN organization_agent_configs c ON c.id=t.config_id JOIN organization_memberships om ON om.organization_id=c.organization_id AND om.user_id=(c.settings->>'principalUserId')::uuid AND om.active LEFT JOIN organization_agent_controls ac ON ac.organization_id=c.organization_id WHERE c.enabled AND t.enabled AND t.trigger_type='schedule' AND c.settings?'principalUserId' AND COALESCE(ac.emergency_stopped,false)=false AND (t.next_fire_at IS NULL OR t.next_fire_at<=now())`;for(const t of due){const bucket=Math.floor(Date.now()/(t.scheduleMinutes*60000));await sql`INSERT INTO agent_runs(organization_id,config_id,trigger_id,requested_by,trigger_type,trigger_key,input,idempotency_key,max_attempts) VALUES(${t.organizationId},${t.configId},${t.id},${t.principalUserId},'schedule','schedule',${sql.json({})},${hash(`${t.id}:${bucket}`)},${t.maxAttempts}) ON CONFLICT(organization_id,idempotency_key) DO NOTHING`;await sql`UPDATE agent_triggers SET last_fired_at=now(),next_fire_at=now()+(${t.scheduleMinutes}||' minutes')::interval WHERE id=${t.id}`}return due.length}
export async function enqueueOperationalAgentEvents(){const sql=getDatabase();let queued=0;const meetings=await sql<Array<{id:string;organizationId:string;hostId:string}>>`SELECT id,organization_id AS "organizationId",host_id AS "hostId" FROM meetings WHERE deleted_at IS NULL AND status IN ('scheduled','live') AND scheduled_start BETWEEN now() AND now()+interval '20 minutes'`;for(const meeting of meetings)queued+=(await emitAgentEvent({organizationId:meeting.organizationId,eventKey:"meeting.starting_soon",payload:{meetingId:meeting.id},actorUserId:meeting.hostId,idempotencyKey:`meeting-starting:${meeting.id}`})).length;const owners=await sql<Array<{organizationId:string;ownerUserId:string}>>`SELECT DISTINCT organization_id AS "organizationId",owner_user_id AS "ownerUserId" FROM meeting_outcomes WHERE type='action' AND status='confirmed' AND due_date<current_date AND owner_user_id IS NOT NULL`;for(const owner of owners)queued+=(await emitAgentEvent({organizationId:owner.organizationId,eventKey:"actions.overdue.detected",payload:{asOf:new Date().toISOString(),ownerUserId:owner.ownerUserId},actorUserId:owner.ownerUserId,idempotencyKey:`overdue:${owner.ownerUserId}:${new Date().toISOString().slice(0,10)}`})).length;return queued}
function planFor(
  agentKey: string,
  input: Record<string, unknown>,
): { goal: string; steps: PlannedStep[] } {
  const meetingId = String(input.meetingId ?? "");
  if (agentKey === "meeting_preparation")
    return {
      goal: "Prepare an authorized meeting briefing",
      steps: [
        {
          tool: "meeting.context.read",
          title: "Read meeting context",
          input: { meetingId },
        },
        {
          tool: "actions.open.list",
          title: "Find relevant open commitments",
          input: { meetingId },
        },
        {
          tool: "memory.decisions.search",
          title: "Find related decisions",
          input: { query: String(input.query ?? "") },
        },
        { tool: "meeting.authority.read", title: "Evaluate meeting authority", input: { meetingId } },
        { tool: "briefing.publish", title: "Publish the meeting briefing", input: { meetingId } },
      ],
    };
  if (agentKey === "meeting_closing")
    return {
      goal: "Check the meeting record and draft follow-through",
      steps: [
        {
          tool: "meeting.context.read",
          title: "Read meeting context",
          input: { meetingId },
        },
        {
          tool: "meeting.outcomes.read",
          title: "Review confirmed and proposed outcomes",
          input: { meetingId },
        },
        { tool: "meeting.authority.read", title: "Read decision and assignment authority", input: { meetingId } },
        { tool: "meeting.unresolved.read", title: "Find unresolved meeting work", input: { meetingId } },
        { tool: "closing.publish", title: "Publish the governed closing report", input: { meetingId } },
      ],
    };
  if (agentKey === "action_follow_through")
    return {
      goal: "Review open commitments and prepare follow-up",
      steps: [
        {
          tool: "actions.open.list",
          title: "Find open and overdue actions",
          input: {},
        },
        {
          tool: "followup.draft",
          title: "Draft accountable follow-up",
          input: {},
        },
        { tool: "followup.publish", title: "Publish the follow-through digest", input: {} },
      ],
    };
  if (agentKey === "organizational_research")
    return {
      goal: "Answer an authorized organizational question with evidence",
      steps: [
        { tool: "memory.research.search", title: "Search authorized organizational memory", input: { query: String(input.query ?? "") } },
        { tool: "research.publish", title: "Publish an evidence-linked answer", input: { query: String(input.query ?? "") } },
      ],
    };
  return {
    goal: "Prepare an external execution proposal",
    steps: [
      {
        tool: "meeting.outcomes.read",
        title: "Read confirmed outcomes",
        input: { meetingId },
      },
      { tool: "meeting.authority.read", title: "Validate decision and assignment authority", input: { meetingId } },
      {
        tool: "integration.execution.propose",
        title: "Prepare an execution proposal",
        input: { meetingId, provider: String(input.provider ?? "") },
      },
      { tool: "integration.execution.create", title: "Create approved Jira or Linear work items", input: { meetingId, provider: String(input.provider ?? "") } },
    ],
  };
}
async function prepare(run: Run) {
  const sql = getDatabase(),
    plan = planFor(run.agentKey, run.input);
  const principal=await getAgentPrincipal({organizationId:run.organizationId,userId:run.requestedBy,runId:run.id});
  const [saved] = await sql<
    Array<{ id: string }>
  >`INSERT INTO agent_plans(run_id,goal,summary,status,finalized_at) VALUES(${run.id},${plan.goal},${`Structured ${run.agentKey.replaceAll("_", " ")} plan`},'ready',now()) ON CONFLICT(run_id) DO UPDATE SET goal=excluded.goal,status='ready',finalized_at=now() RETURNING id`;
  for (const [order, step] of plan.steps.entries()) {
    const [tool] = await sql<
      Array<{ id: string; allowed: boolean; requiresApproval: boolean }>
    >`SELECT t.id,p.allowed,t.requires_approval AS "requiresApproval" FROM agent_tools t JOIN organization_agent_tool_permissions p ON p.tool_id=t.id AND p.config_id=${run.configId} WHERE t.key=${step.tool} AND t.enabled`;
    if (!tool?.allowed)
      throw new Error(`Agent is not permitted to use ${step.tool}.`);
    await sql`INSERT INTO agent_execution_steps(plan_id,step_order,tool_id,title,input,max_attempts,idempotency_key) VALUES(${saved.id},${order},${tool.id},${step.title},${sql.json(json(step.input))},${run.maxAttempts},${hash(`${run.id}:${order}:${step.tool}`)}) ON CONFLICT(plan_id,step_order) DO NOTHING`;
  }
  await sql`UPDATE agent_runs SET status='ready',context_manifest=${sql.json(json({ version: 2, purpose: plan.goal, organizationId: run.organizationId, principalUserId:principal.userId,principalRole:principal.role,accessMode:principal.isAdministrator?"organization_admin":"user_scoped",delegationIds:principal.delegationIds, meetingId: run.input.meetingId || null, requestedFields: Object.keys(run.input), authorizedFields: ["meetingId", "query", "provider"], excludedCategories: ["unrelated_meetings","mailbox_content", "email_content", "credentials"], generatedAt: new Date().toISOString() }))} WHERE id=${run.id}`;
  await recordAgentActivity({organizationId:run.organizationId,runId:run.id,actorType:"agent",eventType:"plan.ready",summary:"Structured plan and authorized context manifest created",details:{goal:plan.goal,stepCount:plan.steps.length}});
}
async function tool(
  handler: string,
  input: Record<string, unknown>,
  run: Run,
  prior: unknown[],
) {
  const sql = getDatabase();
  const principal=await getAgentPrincipal({organizationId:run.organizationId,userId:run.requestedBy});
  if (handler === "meeting_context_read") {
    const meetingId = String(input.meetingId);
    await requireAgentMeetingAccess({organizationId:run.organizationId,meetingId,principal,agentDefinitionId:run.agentDefinitionId});
    const [meeting] =
      await sql`SELECT id,title,status,scheduled_start AS "scheduledStart",duration_minutes AS "durationMinutes" FROM meetings WHERE id=${meetingId} AND organization_id=${run.organizationId} AND deleted_at IS NULL`;
    if (!meeting) throw new Error("Authorized meeting was not found.");
    const participants =
      await sql`SELECT u.id,u.name,mp.role::text AS role FROM meeting_participants mp JOIN users u ON u.id=mp.user_id WHERE mp.meeting_id=${meetingId}`;
    return { meeting, participants };
  }
  if (handler === "meeting_outcomes_read") {
    const meetingId = String(input.meetingId);
    await requireAgentMeetingAccess({organizationId:run.organizationId,meetingId,principal,agentDefinitionId:run.agentDefinitionId});
    return sql`SELECT o.id,o.type::text,o.title,o.details,o.status::text,o.due_date AS "dueDate",u.name AS owner FROM meeting_outcomes o JOIN meetings m ON m.id=o.meeting_id LEFT JOIN users u ON u.id=o.owner_user_id WHERE o.meeting_id=${meetingId} AND o.organization_id=${run.organizationId} AND m.deleted_at IS NULL ORDER BY o.sort_order`;
  }
  if (handler === "actions_open_list")
    return sql`SELECT o.id,o.title,o.due_date AS "dueDate",o.status::text,u.name AS owner,m.id AS "meetingId",m.title AS "meetingTitle" FROM meeting_outcomes o JOIN meetings m ON m.id=o.meeting_id LEFT JOIN users u ON u.id=o.owner_user_id WHERE o.organization_id=${run.organizationId} AND o.type='action' AND o.status IN ('draft','confirmed') AND m.deleted_at IS NULL AND (${principal.isAdministrator} OR o.owner_user_id=${principal.userId} OR m.host_id=${principal.userId} OR EXISTS(SELECT 1 FROM meeting_participants mp WHERE mp.meeting_id=m.id AND mp.user_id=${principal.userId}) OR EXISTS(SELECT 1 FROM agent_delegations d WHERE d.organization_id=${run.organizationId} AND d.delegate_user_id=${principal.userId} AND d.scope_type='meeting' AND d.scope_id=m.id AND d.revoked_at IS NULL AND d.effective_from<=now() AND (d.expires_at IS NULL OR d.expires_at>now()))) ORDER BY o.due_date NULLS LAST LIMIT 100`;
  if (handler === "memory_decisions_search") {
    const query = String(input.query ?? "").trim();
    return sql`SELECT o.id,o.title,o.details,m.id AS "meetingId",m.title AS "meetingTitle" FROM meeting_outcomes o JOIN meetings m ON m.id=o.meeting_id WHERE o.organization_id=${run.organizationId} AND o.type='decision' AND o.status='confirmed' AND m.deleted_at IS NULL AND (${principal.isAdministrator} OR m.host_id=${principal.userId} OR EXISTS(SELECT 1 FROM meeting_participants mp WHERE mp.meeting_id=m.id AND mp.user_id=${principal.userId}) OR EXISTS(SELECT 1 FROM agent_delegations d WHERE d.organization_id=${run.organizationId} AND d.delegate_user_id=${principal.userId} AND d.scope_type='meeting' AND d.scope_id=m.id AND d.revoked_at IS NULL AND d.effective_from<=now() AND (d.expires_at IS NULL OR d.expires_at>now()))) AND (${query}='' OR o.title ILIKE ${`%${query}%`} OR o.details ILIKE ${`%${query}%`}) ORDER BY o.confirmed_at DESC NULLS LAST LIMIT 30`;
  }
  if (handler === "meeting_authority_read") {
    const meetingId=String(input.meetingId??"");
    if(meetingId)await requireAgentMeetingAccess({organizationId:run.organizationId,meetingId,principal,agentDefinitionId:run.agentDefinitionId});
    return meetingId?sql`SELECT e.id,e.status,e.reason,e.evaluation_type AS "evaluationType",o.id AS "outcomeId",o.title,o.type::text FROM meeting_authority_evaluations e JOIN meeting_outcomes o ON o.id=e.outcome_id JOIN meetings m ON m.id=e.meeting_id WHERE e.organization_id=${run.organizationId} AND e.meeting_id=${meetingId} AND m.deleted_at IS NULL ORDER BY e.evaluated_at DESC LIMIT 100`:sql`SELECT e.id,e.status,e.reason,e.evaluation_type AS "evaluationType",o.id AS "outcomeId",o.title,o.type::text FROM meeting_authority_evaluations e JOIN meeting_outcomes o ON o.id=e.outcome_id JOIN meetings m ON m.id=e.meeting_id WHERE e.organization_id=${run.organizationId} AND o.type='action' AND o.status='confirmed' AND m.deleted_at IS NULL AND (${principal.isAdministrator} OR o.owner_user_id=${principal.userId} OR m.host_id=${principal.userId} OR EXISTS(SELECT 1 FROM meeting_participants mp WHERE mp.meeting_id=m.id AND mp.user_id=${principal.userId}) OR EXISTS(SELECT 1 FROM agent_delegations d WHERE d.organization_id=${run.organizationId} AND d.delegate_user_id=${principal.userId} AND d.scope_type='meeting' AND d.scope_id=m.id AND 'read'=ANY(d.permissions) AND d.revoked_at IS NULL AND d.effective_from<=now() AND (d.expires_at IS NULL OR d.expires_at>now()))) ORDER BY e.evaluated_at DESC LIMIT 100`;
  }
  if (handler === "meeting_unresolved_read") {
    const meetingId=String(input.meetingId);
    await requireAgentMeetingAccess({organizationId:run.organizationId,meetingId,principal,agentDefinitionId:run.agentDefinitionId});
    return sql`SELECT i.id,i.type::text,i.title,i.details,i.confidence FROM live_intelligence_items i JOIN meetings m ON m.id=i.meeting_id WHERE i.meeting_id=${meetingId} AND i.organization_id=${run.organizationId} AND i.type IN ('question','risk','unresolved') AND i.status NOT IN ('dismissed','completed') AND m.deleted_at IS NULL ORDER BY i.created_at`;
  }
  if (handler === "memory_research_search") {
    const query=String(input.query??"").trim();if(!query)throw new Error("A research question is required.");
    const decisions=await sql`SELECT o.id,'decision' AS type,o.title,o.details,m.id AS "meetingId",m.title AS "meetingTitle" FROM meeting_outcomes o JOIN meetings m ON m.id=o.meeting_id WHERE o.organization_id=${run.organizationId} AND o.type='decision' AND o.status='confirmed' AND m.deleted_at IS NULL AND (${principal.isAdministrator} OR m.host_id=${principal.userId} OR EXISTS(SELECT 1 FROM meeting_participants mp WHERE mp.meeting_id=m.id AND mp.user_id=${principal.userId}) OR EXISTS(SELECT 1 FROM agent_delegations d WHERE d.organization_id=${run.organizationId} AND d.delegate_user_id=${principal.userId} AND d.scope_type='meeting' AND d.scope_id=m.id AND d.revoked_at IS NULL AND d.effective_from<=now() AND (d.expires_at IS NULL OR d.expires_at>now()))) AND (o.title ILIKE ${`%${query}%`} OR o.details ILIKE ${`%${query}%`}) ORDER BY o.confirmed_at DESC NULLS LAST LIMIT 30`;
    const actions=await sql`SELECT o.id,'action' AS type,o.title,o.details,m.id AS "meetingId",m.title AS "meetingTitle" FROM meeting_outcomes o JOIN meetings m ON m.id=o.meeting_id WHERE o.organization_id=${run.organizationId} AND o.type='action' AND m.deleted_at IS NULL AND (${principal.isAdministrator} OR o.owner_user_id=${principal.userId} OR m.host_id=${principal.userId} OR EXISTS(SELECT 1 FROM meeting_participants mp WHERE mp.meeting_id=m.id AND mp.user_id=${principal.userId}) OR EXISTS(SELECT 1 FROM agent_delegations d WHERE d.organization_id=${run.organizationId} AND d.delegate_user_id=${principal.userId} AND d.scope_type='meeting' AND d.scope_id=m.id AND d.revoked_at IS NULL AND d.effective_from<=now() AND (d.expires_at IS NULL OR d.expires_at>now()))) AND (o.title ILIKE ${`%${query}%`} OR o.details ILIKE ${`%${query}%`}) ORDER BY o.created_at DESC LIMIT 30`;
    const transcript=await sql`SELECT ts.id,'transcript' AS type,left(ts.text,800) AS title,m.id AS "meetingId",m.title AS "meetingTitle",ts.start_time_ms AS "startTimeMs",u.name AS speaker FROM transcript_segments ts JOIN meetings m ON m.id=ts.meeting_id LEFT JOIN users u ON u.id=ts.speaker_user_id WHERE m.organization_id=${run.organizationId} AND m.deleted_at IS NULL AND (${principal.isAdministrator} OR m.host_id=${principal.userId} OR EXISTS(SELECT 1 FROM meeting_participants mp WHERE mp.meeting_id=m.id AND mp.user_id=${principal.userId}) OR EXISTS(SELECT 1 FROM agent_delegations d WHERE d.organization_id=${run.organizationId} AND d.delegate_user_id=${principal.userId} AND d.scope_type='meeting' AND d.scope_id=m.id AND d.revoked_at IS NULL AND d.effective_from<=now() AND (d.expires_at IS NULL OR d.expires_at>now()))) AND ts.is_final AND ts.text ILIKE ${`%${query}%`} ORDER BY ts.created_at DESC LIMIT 30`;
    return [...decisions,...actions,...transcript];
  }
  if (handler === "followup_draft") {
    const actions = (
      prior
        .flat()
        .filter(
          (x) => x && typeof x === "object" && "title" in (x as object),
        ) as Array<{ title: string; owner?: string; dueDate?: string }>
    ).slice(0, 20);
    return {
      subject: "Meeting follow-through",
      body: actions.length
        ? actions
            .map(
              (x) =>
                `• ${x.title}${x.owner ? ` — ${x.owner}` : ""}${x.dueDate ? ` (${x.dueDate})` : ""}`,
            )
            .join("\n")
        : "No open commitments require follow-up.",
      sent: false,
    };
  }
  if (handler === "integration_execution_propose")
    {const meetingId=String(input.meetingId),provider=String(input.provider);await requireAgentMeetingAccess({organizationId:run.organizationId,meetingId,principal,agentDefinitionId:run.agentDefinitionId});if(!["jira","linear"].includes(provider))throw new Error("Choose Jira or Linear.");const actions=await sql<Array<{id:string;title:string;details:string;dueDate:string|null;owner:string|null;authorityStatus:string|null;authorityReason:string|null}>>`SELECT o.id,o.title,o.details,o.due_date AS "dueDate",u.name AS owner,ae.status AS "authorityStatus",ae.reason AS "authorityReason" FROM meeting_outcomes o LEFT JOIN users u ON u.id=o.owner_user_id LEFT JOIN meeting_authority_evaluations ae ON ae.outcome_id=o.id AND ae.evaluation_type='action_assignment' WHERE o.meeting_id=${meetingId} AND o.organization_id=${run.organizationId} AND o.type='action' AND o.status='confirmed' ORDER BY o.sort_order`;if(!actions.length)throw new Error("No confirmed actions are available.");const content={provider,meetingId,title:`Create ${actions.length} ${provider} work item${actions.length===1?"":"s"}`,actions,executed:false,requiresApproval:true};const [artifact]=await sql<Array<{id:string}>>`INSERT INTO agent_artifacts(organization_id,run_id,meeting_id,created_for_user_id,artifact_type,title,content,evidence_count,authority_status,status) VALUES(${run.organizationId},${run.id},${meetingId},${principal.userId},'execution_proposal',${content.title},${sql.json(json(content))},${actions.length},${actions.every(a=>['authorized','needs_approval'].includes(a.authorityStatus??''))?"review_required":"denied"},'draft') ON CONFLICT(run_id,artifact_type) DO UPDATE SET content=excluded.content,evidence_count=excluded.evidence_count,authority_status=excluded.authority_status,updated_at=now() RETURNING id`;return {id:artifact.id,type:"execution_proposal",...content}}
  if (handler === "integration_execution_create") {const meetingId=String(input.meetingId);await requireAgentMeetingAccess({organizationId:run.organizationId,meetingId,principal,agentDefinitionId:run.agentDefinitionId});const created=await createGovernedWorkItems({organizationId:run.organizationId,meetingId,provider:String(input.provider) as "jira"|"linear"});await sql`UPDATE agent_artifacts SET status='published',authority_status='authorized',content=content||${sql.json(json({executed:true,externalObjects:created}))},updated_at=now() WHERE run_id=${run.id} AND artifact_type='execution_proposal'`;return created}
  if (["briefing_publish","closing_publish","followup_publish","research_publish"].includes(handler)) {
    const rows=prior.flat().filter(x=>x&&typeof x==="object") as Array<Record<string,unknown>>,meetingId=String(input.meetingId??"")||null;
    const type=handler==="briefing_publish"?"meeting_briefing":handler==="closing_publish"?"closing_report":handler==="followup_publish"?"followup_digest":"research_answer";
    const title=type==="meeting_briefing"?"Meeting preparation briefing":type==="closing_report"?"Governed meeting closing report":type==="followup_digest"?"Action follow-through digest":`Research: ${String(input.query??"")}`;
    const authorityRows=rows.filter(x=>"evaluationType" in x),blocked=authorityRows.filter(x=>!["authorized","needs_approval"].includes(String(x.status)));
    const content={summary:type==="research_answer"?rows.slice(0,8).map(x=>String(x.details??x.title??"")).filter(Boolean).join(" ")||"No authorized evidence matched the question.":title,question:input.query??null,decisions:rows.filter(x=>x.type==="decision"),actions:rows.filter(x=>x.type==="action"||"dueDate" in x),unresolved:rows.filter(x=>["question","risk","unresolved"].includes(String(x.type))),sources:rows.slice(0,100),authority:{evaluated:authorityRows.length,blocked:blocked.length}};
    const [artifact]=await sql<Array<{id:string}>>`INSERT INTO agent_artifacts(organization_id,run_id,meeting_id,created_for_user_id,artifact_type,title,content,evidence_count,authority_status) VALUES(${run.organizationId},${run.id},${meetingId},${principal.userId},${type},${title},${sql.json(json(content))},${rows.length},${blocked.length?"denied":authorityRows.length?"authorized":"not_required"}) ON CONFLICT(run_id,artifact_type) DO UPDATE SET content=excluded.content,evidence_count=excluded.evidence_count,authority_status=excluded.authority_status,updated_at=now() RETURNING id`;
    return {id:artifact.id,type,title,meetingId,url:`/admin/agents/activity?runId=${run.id}`,authorityStatus:blocked.length?"denied":authorityRows.length?"authorized":"not_required",content};
  }
  throw new Error("Tool handler is not registered.");
}
export async function processAgentRun(runId?: string) {
  const sql = getDatabase();
  const workerId=process.env.WORKER_ID??`${process.env.HOSTNAME??"worker"}:${randomUUID()}`;
  await expireAgentApprovals();
  const [run] = await sql.begin(async (tx) => {
    const rows = runId
      ? await tx<
          Array<Run & { agentKey: string }>
        >`SELECT r.id,r.organization_id AS "organizationId",r.config_id AS "configId",r.requested_by AS "requestedBy",c.agent_definition_id AS "agentDefinitionId",r.input,r.attempt,r.max_attempts AS "maxAttempts",a.key AS "agentKey",c.timeout_seconds AS "timeoutSeconds" FROM agent_runs r JOIN organization_agent_configs c ON c.id=r.config_id JOIN agent_definitions a ON a.id=c.agent_definition_id LEFT JOIN organization_agent_controls ac ON ac.organization_id=r.organization_id WHERE r.id=${runId} AND r.status IN ('queued','ready','retry_wait') AND COALESCE(ac.emergency_stopped,false)=false AND (SELECT count(*) FROM agent_runs x WHERE x.config_id=c.id AND x.status IN ('planning','running'))<c.concurrency_limit FOR UPDATE OF r SKIP LOCKED`
      : await tx<
          Array<Run & { agentKey: string }>
        >`SELECT r.id,r.organization_id AS "organizationId",r.config_id AS "configId",r.requested_by AS "requestedBy",c.agent_definition_id AS "agentDefinitionId",r.input,r.attempt,r.max_attempts AS "maxAttempts",a.key AS "agentKey",c.timeout_seconds AS "timeoutSeconds" FROM agent_runs r JOIN organization_agent_configs c ON c.id=r.config_id JOIN agent_definitions a ON a.id=c.agent_definition_id LEFT JOIN organization_agent_controls ac ON ac.organization_id=r.organization_id WHERE r.status IN ('queued','ready','retry_wait') AND r.available_at<=now() AND COALESCE(ac.emergency_stopped,false)=false AND (SELECT count(*) FROM agent_runs x WHERE x.config_id=c.id AND x.status IN ('planning','running'))<c.concurrency_limit ORDER BY r.created_at LIMIT 1 FOR UPDATE OF r SKIP LOCKED`;
    if (rows[0])
      await tx`UPDATE agent_runs SET status='planning',attempt=attempt+1,started_at=COALESCE(started_at,now()),worker_id=${workerId},locked_at=now(),heartbeat_at=now(),lease_expires_at=now()+interval '2 minutes' WHERE id=${rows[0].id}`;
    return rows;
  });
  if (!run) return null;
  try {
    await prepare(run);
    await sql`UPDATE agent_runs SET status='running',heartbeat_at=now(),lease_expires_at=now()+interval '2 minutes' WHERE id=${run.id} AND worker_id=${workerId}`;
    await sql`UPDATE agent_plans SET status='executing' WHERE run_id=${run.id}`;
    const steps = await sql<
        Array<{
          id: string;
          handler: string;
          toolKey: string;
          toolId: string;
          agentDefinitionId: string;
          riskLevel: "read" | "draft" | "write" | "sensitive";
          reversibility: "reversible" | "irreversible" | "not_applicable";
          requiresApproval: boolean;
          input: Record<string, unknown>;
          title: string;
        }>
      >`SELECT s.id,s.title,s.tool_id AS "toolId",c.agent_definition_id AS "agentDefinitionId",t.key AS "toolKey",t.handler_key AS handler,t.requires_approval AS "requiresApproval",t.risk_level AS "riskLevel",t.reversibility,s.input FROM agent_execution_steps s JOIN agent_plans p ON p.id=s.plan_id JOIN agent_runs r ON r.id=p.run_id JOIN organization_agent_configs c ON c.id=r.config_id JOIN agent_tools t ON t.id=s.tool_id WHERE p.run_id=${run.id} AND s.status<>'completed' ORDER BY s.step_order`,
      outputs: unknown[] = (await sql`SELECT output FROM agent_execution_steps s JOIN agent_plans p ON p.id=s.plan_id WHERE p.run_id=${run.id} AND s.status='completed' ORDER BY s.step_order`).map(row=>row.output);
    for (const step of steps) {
      await sql`UPDATE agent_runs SET heartbeat_at=now(),lease_expires_at=now()+interval '2 minutes' WHERE id=${run.id} AND worker_id=${workerId}`;
      if (await isAgentEmergencyStopped(run.organizationId)) {
        await sql`UPDATE agent_runs SET status='cancelled',completed_at=now(),last_error='Emergency agent shutdown.',worker_id=NULL,locked_at=NULL,lease_expires_at=NULL WHERE id=${run.id}`;
        return { runId: run.id, status: "cancelled" };
      }
      const authority=await evaluateAgentStepAuthority({organizationId:run.organizationId,runId:run.id,stepId:step.id,actorUserId:run.requestedBy,meetingId:String(step.input.meetingId??run.input.meetingId??"")||undefined,riskLevel:step.riskLevel,requiresApproval:step.requiresApproval});
      await recordAgentActivity({organizationId:run.organizationId,runId:run.id,stepId:step.id,actorType:"agent",eventType:"authority.evaluated",summary:authority.reason,details:{status:authority.status,riskLevel:step.riskLevel}});
      const authorization = await authorizeAgentStep({
        id: step.id,
        runId: run.id,
        organizationId: run.organizationId,
        agentDefinitionId: step.agentDefinitionId,
        toolId: step.toolId,
        title: step.title,
        input: step.input,
        riskLevel: step.riskLevel,
        reversibility: step.reversibility,
        toolRequiresApproval: step.requiresApproval,
      });
      if (authorization.state === "pending") {
        await sql`UPDATE agent_execution_steps SET status='approval_required' WHERE id=${step.id}`;
        await sql`UPDATE agent_runs SET status='approval_required',worker_id=NULL,locked_at=NULL,lease_expires_at=NULL WHERE id=${run.id}`;
        await sql`INSERT INTO agent_run_events(run_id,step_id,event_type,severity,details) VALUES(${run.id},${step.id},'step.approval_required','warning',${sql.json({ handler: step.handler, requestId: authorization.requestId })})`;
        return { runId: run.id, status: "approval_required" };
      }
      if (authorization.state === "denied") throw new Error("Agent action denied by approval policy.");
      if (authorization.state === "stopped") return { runId: run.id, status: "cancelled" };
      await sql`UPDATE agent_execution_steps SET status='running',attempt=attempt+1,started_at=now() WHERE id=${step.id}`;
      const [manifest]=await sql<Array<{contextManifest:unknown}>>`SELECT context_manifest AS "contextManifest" FROM agent_runs WHERE id=${run.id}`;
      const auditId=await recordToolAuditStart({organizationId:run.organizationId,runId:run.id,stepId:step.id,toolId:step.toolId,actorUserId:run.requestedBy,authorityEvaluationId:authority.id,contextManifest:manifest.contextManifest,toolInput:step.input});
      await recordAgentActivity({organizationId:run.organizationId,runId:run.id,stepId:step.id,actorType:"agent",eventType:"tool.started",summary:`Started ${step.title}`,details:{tool:step.toolKey,auditId}});
      try{const output=await Promise.race([tool(step.handler,step.input,run,outputs),new Promise((_,reject)=>setTimeout(()=>reject(new Error(`Agent step timed out after ${run.timeoutSeconds} seconds.`)),run.timeoutSeconds*1000))]);outputs.push(output);await sql`UPDATE agent_execution_steps SET status='completed',output=${sql.json(json(sanitizeAgentData(output)))},error=NULL,completed_at=now() WHERE id=${step.id}`;await recordToolAuditFinish({auditId,organizationId:run.organizationId,runId:run.id,stepId:step.id,output});await captureStepEvidence({organizationId:run.organizationId,runId:run.id,stepId:step.id,meetingId:String(step.input.meetingId??run.input.meetingId??"")||undefined,toolKey:step.toolKey,toolInput:step.input,output});await recordAgentActivity({organizationId:run.organizationId,runId:run.id,stepId:step.id,actorType:"agent",eventType:"tool.completed",summary:`Completed ${step.title}`,details:{tool:step.toolKey,auditId}})}catch(error){const message=error instanceof Error?error.message:"Agent step failed.";await sql`UPDATE agent_execution_steps SET status='failed',error=${message},completed_at=now() WHERE id=${step.id}`;await recordToolAuditFinish({auditId,organizationId:run.organizationId,runId:run.id,stepId:step.id,error:message});await recordAgentActivity({organizationId:run.organizationId,runId:run.id,stepId:step.id,actorType:"agent",eventType:"tool.failed",summary:message,details:{tool:step.toolKey,auditId}});throw error}
    }
    await sql`UPDATE agent_plans SET status='completed' WHERE run_id=${run.id}`;
    await sql`UPDATE agent_runs SET status='completed',completed_at=now(),last_error=NULL,worker_id=NULL,locked_at=NULL,lease_expires_at=NULL WHERE id=${run.id}`;
    await sql`INSERT INTO agent_run_events(run_id,event_type,details) VALUES(${run.id},'run.completed',${sql.json({ stepCount: steps.length })})`;
    await recordAgentActivity({organizationId:run.organizationId,runId:run.id,actorType:"agent",eventType:"run.completed",summary:"Agent run completed",details:{stepCount:steps.length}});
    return { runId: run.id, status: "completed" };
  } catch (e) {
    const message = e instanceof Error ? e.message : "Agent run failed.",
      [state] = await sql<
        Array<{ attempt: number; maxAttempts: number }>
      >`SELECT attempt,max_attempts AS "maxAttempts" FROM agent_runs WHERE id=${run.id}`,
      retry = state.attempt < state.maxAttempts;
    await sql`UPDATE agent_runs SET status=${retry ? "retry_wait" : "failed"},available_at=${new Date(Date.now() + Math.min(300000, 1000 * 2 ** state.attempt))},last_error=${message},completed_at=${retry ? null : new Date()},worker_id=NULL,locked_at=NULL,lease_expires_at=NULL WHERE id=${run.id}`;
    await sql`INSERT INTO agent_run_events(run_id,event_type,severity,details) VALUES(${run.id},${retry ? "run.retry_scheduled" : "run.failed"},'error',${sql.json({ message, attempt: state.attempt })})`;
    await recordAgentActivity({organizationId:run.organizationId,runId:run.id,actorType:"agent",eventType:retry?"run.retry_scheduled":"run.failed",summary:retry?"Agent run scheduled for retry":message,details:{message,attempt:state.attempt}});
    return {
      runId: run.id,
      status: retry ? "retry_wait" : "failed",
      error: message,
    };
  }
}
export async function processAgentQueue(limit = 20) {
  const sql=getDatabase();
  await sql`UPDATE agent_runs SET status='retry_wait',available_at=now(),worker_id=NULL,locked_at=NULL,lease_expires_at=NULL,last_error='Worker lease expired; safely returned to queue.' WHERE status IN ('planning','running') AND lease_expires_at<now()`;
  const results = [];
  for (let i = 0; i < limit; i++) {
    const result = await processAgentRun();
    if (!result) break;
    results.push(result);
  }
  return results;
}
