import { NextResponse } from "next/server";
import { z } from "zod";
import { getDatabase } from "@/lib/db";
import { pilotLaunchReady } from "@/lib/pilot-safety";
import { getSession } from "@/lib/session";

const settingsSchema = z.object({
  action: z.literal("settings"),
  status: z.enum(["setup", "active", "paused", "completed"]),
  targetParticipants: z.number().int().min(2).max(100),
  targetMeetings: z.number().int().min(1).max(200),
  supportContact: z.string().trim().max(200),
  incidentContact: z.string().trim().max(200),
  allowSensitiveMeetings: z.boolean(),
  recordingEnabled: z.boolean(),
  agentMode: z.enum(["draft_only", "approval_required", "policy_managed"]),
  retentionDays: z.number().int().min(1).max(90),
});
const schema = z.discriminatedUnion("action", [
  settingsSchema,
  z.object({
    action: z.literal("readiness"),
    itemKey: z.string().min(3).max(100),
    completed: z.boolean(),
    notes: z.string().max(1000),
  }),
  z.object({
    action: z.literal("incident"),
    severity: z.enum(["low", "medium", "high", "critical"]),
    title: z.string().min(4).max(200),
    description: z.string().min(4).max(4000),
    meetingId: z.string().uuid().nullable(),
  }),
  z.object({
    action: z.literal("resolve_incident"),
    incidentId: z.string().uuid(),
  }),
]);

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
  const [settings, readiness, meetings, feedback, incidents, corrections] =
    await Promise.all([
      sql`SELECT status::text,starts_at AS "startsAt",ends_at AS "endsAt",target_participants AS "targetParticipants",target_meetings AS "targetMeetings",support_contact AS "supportContact",incident_contact AS "incidentContact",allow_sensitive_meetings AS "allowSensitiveMeetings",recording_enabled AS "recordingEnabled",agent_mode::text AS "agentMode",retention_days AS "retentionDays",minimum_join_success::float AS "minimumJoinSuccess",minimum_evidence_precision::float AS "minimumEvidencePrecision",minimum_reuse_intent::float AS "minimumReuseIntent" FROM organization_pilot_settings WHERE organization_id=${s.organizationId}`,
      sql<
        Array<{
          itemKey: string;
          completed: boolean;
          completedAt: Date | null;
          notes: string;
        }>
      >`SELECT item_key AS "itemKey",completed,completed_at AS "completedAt",notes FROM pilot_readiness_items WHERE organization_id=${s.organizationId} ORDER BY item_key`,
      sql`SELECT count(*)::int AS total,count(*) FILTER(WHERE status IN ('confirmed','archived'))::int AS completed,count(*) FILTER(WHERE status='cancelled')::int AS cancelled,COALESCE(sum((SELECT count(*) FROM attendance_events ae WHERE ae.meeting_id=m.id AND ae.event_type='joined')),0)::int AS joins FROM meetings m WHERE organization_id=${s.organizationId} AND created_at>=COALESCE((SELECT starts_at FROM organization_pilot_settings WHERE organization_id=${s.organizationId}),now()-interval '30 days')`,
      sql`SELECT count(*)::int AS responses,COALESCE(round(avg(meeting_quality)::numeric,1),0)::float AS "meetingQuality",COALESCE(round(avg(transcript_quality)::numeric,1),0)::float AS "transcriptQuality",COALESCE(round(avg(trust_score)::numeric,1),0)::float AS trust,COALESCE(round(100.0*count(*) FILTER(WHERE use_again)/NULLIF(count(*),0),1),0)::float AS "reuseIntent" FROM pilot_feedback WHERE organization_id=${s.organizationId}`,
      sql<
        Array<{
          id: string;
          severity: string;
          title: string;
          description: string;
          status: string;
          createdAt: Date;
          resolvedAt: Date | null;
        }>
      >`SELECT id,severity::text,title,description,status,created_at AS "createdAt",resolved_at AS "resolvedAt" FROM pilot_incidents WHERE organization_id=${s.organizationId} ORDER BY (status='resolved'),created_at DESC LIMIT 50`,
      sql`SELECT count(*)::int AS total,count(*) FILTER(WHERE correction_type IN ('rejected','edited','attribution'))::int AS corrected FROM intelligence_human_corrections WHERE organization_id=${s.organizationId} AND created_at>=COALESCE((SELECT starts_at FROM organization_pilot_settings WHERE organization_id=${s.organizationId}),now()-interval '30 days')`,
    ]);
  const config = settings[0] ?? {};
  return NextResponse.json({
    settings: config,
    readiness,
    metrics: {
      meetings: meetings[0],
      feedback: feedback[0],
      corrections: corrections[0],
      openIncidents: incidents.filter((x) => x.status !== "resolved").length,
    },
    incidents,
    launchReady: pilotLaunchReady(
      readiness,
      config as { supportContact: string; incidentContact: string },
    ),
  });
}

export async function POST(request: Request) {
  const s = await admin();
  if (!s)
    return NextResponse.json(
      { error: "Administrator access required." },
      { status: 403 },
    );
  const parsed = schema.safeParse(await request.json());
  if (!parsed.success)
    return NextResponse.json(
      { error: "Invalid pilot setting." },
      { status: 400 },
    );
  const d = parsed.data,
    sql = getDatabase();
  if (d.action === "settings") {
    const readiness = await sql<
      Array<{ completed: boolean }>
    >`SELECT completed FROM pilot_readiness_items WHERE organization_id=${s.organizationId}`;
    if (
      d.status === "active" &&
      !pilotLaunchReady(readiness, {
        supportContact: d.supportContact,
        incidentContact: d.incidentContact,
      })
    )
      return NextResponse.json(
        {
          error:
            "Complete every readiness item and add support and incident contacts before activating the pilot.",
        },
        { status: 409 },
      );
    await sql`UPDATE organization_pilot_settings SET status=${d.status},starts_at=CASE WHEN ${d.status}='active' AND starts_at IS NULL THEN now() ELSE starts_at END,ends_at=CASE WHEN ${d.status}='completed' THEN now() ELSE ends_at END,target_participants=${d.targetParticipants},target_meetings=${d.targetMeetings},support_contact=${d.supportContact},incident_contact=${d.incidentContact},allow_sensitive_meetings=${d.allowSensitiveMeetings},recording_enabled=${d.recordingEnabled},agent_mode=${d.agentMode},retention_days=${d.retentionDays},updated_by=${s.userId},updated_at=now() WHERE organization_id=${s.organizationId}`;
    await sql`UPDATE organization_governance_policies SET retention_days=LEAST(retention_days,${d.retentionDays}),recording_enabled=${d.recordingEnabled},sensitive_data_mode=${d.allowSensitiveMeetings},policy_version='v'||(substring(policy_version from 2)::int+1),updated_by=${s.userId},updated_at=now() WHERE organization_id=${s.organizationId}`;
    if (d.status === "paused")
      await sql`INSERT INTO organization_agent_controls(organization_id,emergency_stopped,stopped_at,stopped_by,stop_reason) VALUES(${s.organizationId},true,now(),${s.userId},'Controlled pilot paused.') ON CONFLICT(organization_id) DO UPDATE SET emergency_stopped=true,stopped_at=now(),stopped_by=${s.userId},stop_reason='Controlled pilot paused.',updated_at=now()`;
    if (d.status === "active")
      await sql`UPDATE organization_agent_controls SET emergency_stopped=false,restored_at=now(),restored_by=${s.userId},updated_at=now() WHERE organization_id=${s.organizationId} AND stop_reason='Controlled pilot paused.'`;
  }
  if (d.action === "readiness")
    await sql`UPDATE pilot_readiness_items SET completed=${d.completed},completed_by=${d.completed ? s.userId : null},completed_at=${d.completed ? new Date() : null},notes=${d.notes} WHERE organization_id=${s.organizationId} AND item_key=${d.itemKey}`;
  if (d.action === "incident")
    await sql`INSERT INTO pilot_incidents(organization_id,reported_by,meeting_id,severity,title,description) VALUES(${s.organizationId},${s.userId},${d.meetingId},${d.severity},${d.title},${d.description})`;
  if (d.action === "resolve_incident")
    await sql`UPDATE pilot_incidents SET status='resolved',resolved_at=now(),updated_at=now() WHERE id=${d.incidentId} AND organization_id=${s.organizationId}`;
  await sql`INSERT INTO pilot_audit_events(organization_id,actor_user_id,event_type,details) VALUES(${s.organizationId},${s.userId},${`pilot.${d.action}`},${sql.json(d)})`;
  return NextResponse.json({ ok: true });
}
