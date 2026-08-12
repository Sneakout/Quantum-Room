import "server-only";
import { createHash } from "node:crypto";
import { getDatabase } from "@/lib/db";
type Policy = {
  id: string;
  name: string;
  authorityType: "decision" | "action_assignment";
  effect: "allow" | "deny" | "require_approval";
  subjectType: string;
  subjectValue: string;
  scopeType: string;
  scopeId: string | null;
  conditions: Record<string, unknown>;
  priority: number;
};
export async function buildMeetingAuthorityContext(
  meetingId: string,
  organizationId: string,
  createdBy: string,
) {
  const sql = getDatabase(),
    asOf = new Date();
  const [meeting, participants, units, relationships, policies] =
    await Promise.all([
      sql`SELECT m.id,m.title,m.host_id AS "hostId",m.status,m.scheduled_start AS "scheduledStart" FROM meetings m WHERE m.id=${meetingId} AND m.organization_id=${organizationId}`,
      sql`SELECT u.id,u.name,mp.role::text AS "meetingRole",om.role::text AS "applicationRole",p.job_title AS "jobTitle" FROM meeting_participants mp JOIN users u ON u.id=mp.user_id JOIN organization_memberships om ON om.user_id=u.id AND om.organization_id=${organizationId} LEFT JOIN organization_employee_profiles p ON p.user_id=u.id AND p.organization_id=${organizationId} AND p.effective_until IS NULL WHERE mp.meeting_id=${meetingId}`,
      sql`SELECT um.user_id AS "userId",ou.id AS "unitId",ou.name,k.key AS "kind",um.membership_role AS role FROM organization_unit_memberships um JOIN organization_units ou ON ou.id=um.unit_id JOIN organization_unit_kinds k ON k.id=ou.kind_id WHERE um.organization_id=${organizationId} AND um.user_id IN(SELECT user_id FROM meeting_participants WHERE meeting_id=${meetingId}) AND um.effective_from<=${asOf} AND (um.effective_until IS NULL OR um.effective_until>${asOf})`,
      sql`WITH RECURSIVE chain(manager_user_id,report_user_id,relationship_type,depth) AS (SELECT r.manager_user_id,r.report_user_id,r.relationship_type,1 FROM organization_reporting_relationships r WHERE r.organization_id=${organizationId} AND r.report_user_id IN(SELECT user_id FROM meeting_participants WHERE meeting_id=${meetingId}) AND r.effective_from<=${asOf} AND (r.effective_until IS NULL OR r.effective_until>${asOf}) UNION ALL SELECT r.manager_user_id,r.report_user_id,r.relationship_type,c.depth+1 FROM organization_reporting_relationships r JOIN chain c ON r.report_user_id=c.manager_user_id WHERE r.organization_id=${organizationId} AND c.depth<8 AND r.effective_from<=${asOf} AND (r.effective_until IS NULL OR r.effective_until>${asOf})) SELECT DISTINCT manager_user_id AS "managerUserId",report_user_id AS "reportUserId",relationship_type AS type FROM chain`,
      sql`SELECT id,name,description,authority_type AS "authorityType",effect,subject_type AS "subjectType",subject_value AS "subjectValue",scope_type AS "scopeType",scope_id AS "scopeId",conditions,priority FROM organization_authority_policies WHERE organization_id=${organizationId} AND active ORDER BY priority`,
    ]);
  if (!meeting[0]) throw new Error("Meeting was not found.");
  const context = {
    meeting: meeting[0],
    participants,
    units,
    relationships,
    policies,
    graphAsOf: asOf.toISOString(),
  };
  const contextHash = createHash("sha256")
    .update(JSON.stringify(context))
    .digest("hex");
  const [saved] = await sql<
    Array<{ id: string }>
  >`INSERT INTO meeting_authority_contexts(meeting_id,organization_id,graph_as_of,context_hash,context,created_by) VALUES(${meetingId},${organizationId},${asOf},${contextHash},${sql.json(JSON.parse(JSON.stringify(context)))},${createdBy}) ON CONFLICT(meeting_id,context_hash) DO UPDATE SET context_hash=excluded.context_hash RETURNING id`;
  return { ...context, contextId: saved.id };
}
function policyMatches(
  policy: Policy,
  subjectId: string | null,
  targetId: string | null,
  context: Awaited<ReturnType<typeof buildMeetingAuthorityContext>>,
) {
  if (policy.scopeType === "meeting" && policy.scopeId !== context.meeting.id)
    return false;
  if (policy.subjectType === "user") return policy.subjectValue === subjectId;
  if (policy.subjectType === "meeting_role")
    return context.participants.some(
      (p) => p.id === subjectId && p.meetingRole === policy.subjectValue,
    );
  if (policy.subjectType === "application_role")
    return context.participants.some(
      (p) => p.id === subjectId && p.applicationRole === policy.subjectValue,
    );
  if (policy.subjectType === "unit_member")
    return context.units.some(
      (u) => u.userId === subjectId && u.unitId === policy.subjectValue,
    );
  if (policy.subjectType === "unit_lead")
    return context.units.some(
      (u) =>
        u.userId === subjectId &&
        u.unitId === policy.subjectValue &&
        ["lead", "owner", "manager"].includes(u.role),
    );
  if (policy.subjectType === "manager" && policy.subjectValue === "self")
    return Boolean(subjectId && targetId && subjectId === targetId);
  if (
    policy.subjectType === "manager" &&
    policy.subjectValue === "direct_report"
  )
    return context.relationships.some(
      (r) =>
        r.managerUserId === subjectId &&
        r.reportUserId === targetId &&
        r.type === "manager",
    );
  return false;
}
async function escalation(
  context: Awaited<ReturnType<typeof buildMeetingAuthorityContext>>,
  subjectId: string | null,
  targetId: string | null,
) {
  const start = targetId || subjectId;
  if (!start)
    return {
      userId: null,
      path: [] as string[],
      reason: "No accountable person was identified.",
    };
  const path: string[] = [start];
  let current = start;
  for (let i = 0; i < 8; i++) {
    const rel = context.relationships.find(
      (r) => r.reportUserId === current && r.type === "manager",
    );
    if (!rel) break;
    path.push(rel.managerUserId);
    current = rel.managerUserId;
    const participant = context.participants.find((p) => p.id === current);
    if (participant)
      return {
        userId: current,
        path,
        reason: `Escalate through the manager chain to ${participant.name}, who is present in this meeting.`,
      };
  }
  return {
    userId: path.length > 1 ? path.at(-1)! : null,
    path,
    reason:
      path.length > 1
        ? "Escalate to the highest known manager in the organization graph."
        : "No manager relationship is available; request host review.",
  };
}
export async function evaluateMeetingAuthority(
  meetingId: string,
  organizationId: string,
  createdBy: string,
) {
  const sql = getDatabase(),
    context = await buildMeetingAuthorityContext(
      meetingId,
      organizationId,
      createdBy,
    );
  const outcomes = await sql<
    Array<{
      id: string;
      type: string;
      title: string;
      ownerUserId: string | null;
      ownerName: string | null;
      speakerIds: string[];
    }>
  >`SELECT o.id,o.type::text,o.title,o.owner_user_id AS "ownerUserId",o.owner_name AS "ownerName",COALESCE(array_agg(DISTINCT ts.speaker_user_id) FILTER(WHERE ts.speaker_user_id IS NOT NULL),'{}') AS "speakerIds" FROM meeting_outcomes o LEFT JOIN meeting_outcome_evidence e ON e.outcome_id=o.id LEFT JOIN transcript_segments ts ON ts.id=e.transcript_segment_id WHERE o.meeting_id=${meetingId} AND o.type IN ('decision','action') GROUP BY o.id`;
  await sql`DELETE FROM meeting_authority_evaluations WHERE meeting_id=${meetingId} AND outcome_id IS NOT NULL`;
  const results = [];
  for (const outcome of outcomes) {
    let targetId = outcome.ownerUserId;
    if (!targetId && outcome.ownerName) {
      const match = context.participants.find(
        (p) => p.name.toLowerCase() === outcome.ownerName!.toLowerCase(),
      );
      targetId = match?.id ?? null;
      if (targetId)
        await sql`UPDATE meeting_outcomes SET owner_user_id=${targetId} WHERE id=${outcome.id}`;
    }
    const type = outcome.type === "decision" ? "decision" : "action_assignment";
    const candidates = outcome.speakerIds.length
      ? outcome.speakerIds
      : [context.meeting.hostId];
    let matched: Policy | undefined,
      subjectId: string | null = null;
    for (const candidate of candidates) {
      matched = (context.policies as unknown as Policy[])
        .filter((p) => p.authorityType === type)
        .find((p) => policyMatches(p, candidate, targetId, context));
      if (matched) {
        subjectId = candidate;
        break;
      }
    }
    const status = matched
      ? matched.effect === "allow"
        ? "authorized"
        : matched.effect === "require_approval"
          ? "needs_approval"
          : "unauthorized"
      : "insufficient_context";
    const reason = matched
      ? `${matched.name}: ${matched.effect.replace("_", " ")} applies.`
      : `No explicit ${type.replace("_", " ")} policy matched the people and scope supported by the evidence.`;
    const [evaluation] = await sql<
      Array<{ id: string }>
    >`INSERT INTO meeting_authority_evaluations(meeting_id,organization_id,outcome_id,evaluation_type,status,subject_user_id,target_user_id,matched_policy_id,reason,context_id) VALUES(${meetingId},${organizationId},${outcome.id},${type},${status},${subjectId},${targetId},${matched?.id ?? null},${reason},${context.contextId}) RETURNING id`;
    let order = 0;
    if (matched)
      await sql`INSERT INTO meeting_authority_evidence(evaluation_id,evidence_type,source_entity_id,label,explanation,data,sort_order) VALUES(${evaluation.id},'policy',${matched.id},${matched.name},${reason},${sql.json(JSON.parse(JSON.stringify(matched.conditions)))},${order++})`;
    for (const speakerId of outcome.speakerIds)
      await sql`INSERT INTO meeting_authority_evidence(evaluation_id,evidence_type,source_entity_id,label,explanation,sort_order) SELECT ${evaluation.id},'transcript',u.id,u.name,'This person spoke in the transcript evidence supporting the outcome.',${order++} FROM users u WHERE u.id=${speakerId}`;
    if (targetId)
      await sql`INSERT INTO meeting_authority_evidence(evaluation_id,evidence_type,source_entity_id,label,explanation,sort_order) SELECT ${evaluation.id},'organization_graph',u.id,u.name,'This person is the proposed action owner resolved against the organization directory.',${order++} FROM users u WHERE u.id=${targetId}`;
    if (status !== "authorized") {
      const recommendation = await escalation(context, subjectId, targetId);
      await sql`INSERT INTO meeting_escalation_recommendations(meeting_id,organization_id,evaluation_id,recommended_user_id,reason,path) VALUES(${meetingId},${organizationId},${evaluation.id},${recommendation.userId},${recommendation.reason},${sql.json(recommendation.path)})`;
    }
    results.push({ outcomeId: outcome.id, status, reason });
  }
  return { contextId: context.contextId, results };
}
export async function authorityReport(
  meetingId: string,
  organizationId: string,
) {
  const sql = getDatabase();
  return sql`SELECT e.id,e.outcome_id AS "outcomeId",o.title,o.type::text,e.evaluation_type AS "evaluationType",e.status,e.reason,su.name AS "subjectName",tu.name AS "targetName",p.name AS "policyName",COALESCE(jsonb_agg(DISTINCT jsonb_build_object('type',ev.evidence_type,'label',ev.label,'explanation',ev.explanation,'data',ev.data)) FILTER(WHERE ev.id IS NOT NULL),'[]') AS evidence,COALESCE(jsonb_agg(DISTINCT jsonb_build_object('recommendedUser',ru.name,'reason',er.reason,'path',er.path)) FILTER(WHERE er.id IS NOT NULL),'[]') AS escalation FROM meeting_authority_evaluations e JOIN meeting_outcomes o ON o.id=e.outcome_id LEFT JOIN users su ON su.id=e.subject_user_id LEFT JOIN users tu ON tu.id=e.target_user_id LEFT JOIN organization_authority_policies p ON p.id=e.matched_policy_id LEFT JOIN meeting_authority_evidence ev ON ev.evaluation_id=e.id LEFT JOIN meeting_escalation_recommendations er ON er.evaluation_id=e.id AND er.status='open' LEFT JOIN users ru ON ru.id=er.recommended_user_id WHERE e.meeting_id=${meetingId} AND e.organization_id=${organizationId} GROUP BY e.id,o.id,su.name,tu.name,p.name ORDER BY o.sort_order`;
}
