import { NextResponse } from "next/server";
import { z } from "zod";
import { getDatabase } from "@/lib/db";
import { getAuthorizedMeeting } from "@/lib/meetings";
import { getSession } from "@/lib/session";
import { enqueueOrganizationEvent } from "@/lib/integrations";
import { emitAgentEvent } from "@/lib/agent-runtime";
import { evaluateMeetingAuthority } from "@/lib/authority-reasoning";

const bodySchema = z.object({
  summary: z.string().min(2).max(10000),
  outcomes: z.array(z.object({ id: z.string(), type:z.enum(["decision","action","question","risk"]), title: z.string().min(2).max(240), details: z.string().max(5000), ownerUserId:z.string().uuid().nullable(), dueDate: z.string(), accepted: z.boolean() })).max(50),
});

export async function POST(request: Request, context: { params: Promise<{ meetingId: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const parsedMeetingId = z.string().uuid().safeParse((await context.params).meetingId);
  if (!parsedMeetingId.success) return NextResponse.json({ error: "Invalid meeting." }, { status: 400 });
  const meeting = await getAuthorizedMeeting(parsedMeetingId.data, session);
  if (!meeting) return NextResponse.json({ error: "Meeting not found." }, { status: 404 });
  if (meeting.hostId !== session.userId) return NextResponse.json({ error: "Only the host can confirm this record." }, { status: 403 });
  const parsed = bodySchema.safeParse(await request.json());
  if (!parsed.success) return NextResponse.json({ error: "Review contains invalid fields." }, { status: 400 });
  const sql = getDatabase();
  await sql.begin(async (tx) => {
    await tx`UPDATE meeting_summaries SET summary_text = ${parsed.data.summary}, status = 'confirmed', confirmed_by = ${session.userId}, confirmed_at = now(), updated_at = now() WHERE meeting_id = ${meeting.id}`;
    for (const outcome of parsed.data.outcomes) {
      const owner=outcome.ownerUserId?await tx<Array<{name:string}>>`SELECT u.name FROM organization_memberships om JOIN users u ON u.id=om.user_id WHERE om.organization_id=${session.organizationId} AND u.id=${outcome.ownerUserId}`:[];
      const before = outcome.id.startsWith("new:")?[]:await tx<Array<{title:string;details:string;owner_name:string|null;due_date:string|null;status:string;run_id:string;model:string;prompt_version:string|null}>>`SELECT mo.title,mo.details,mo.owner_name,mo.due_date::text,mo.status::text,mo.run_id,mir.model,mir.prompt_version FROM meeting_outcomes mo JOIN meeting_intelligence_runs mir ON mir.id=mo.run_id WHERE mo.id = ${outcome.id} AND mo.meeting_id = ${meeting.id}`;
      const dueDate = /^\d{4}-\d{2}-\d{2}$/.test(outcome.dueDate) ? outcome.dueDate : null;
      const status = outcome.accepted ? "confirmed" : "rejected";
      if(!before.length){const [summary]=await tx<Array<{runId:string;model:string;promptVersion:string|null}>>`SELECT ms.run_id AS "runId",mir.model,mir.prompt_version AS "promptVersion" FROM meeting_summaries ms JOIN meeting_intelligence_runs mir ON mir.id=ms.run_id WHERE ms.meeting_id=${meeting.id}`;if(!summary)continue;const [created]=await tx<Array<{id:string}>>`INSERT INTO meeting_outcomes(meeting_id,organization_id,run_id,type,title,details,owner_user_id,owner_name,due_date,confidence,status,confirmed_by,confirmed_at) VALUES(${meeting.id},${session.organizationId},${summary.runId},${outcome.type},${outcome.title},${outcome.details},${outcome.ownerUserId},${owner[0]?.name??null},${dueDate},1,${status},${session.userId},now()) RETURNING id`;await tx`INSERT INTO meeting_intelligence_revisions(meeting_id,outcome_id,actor_user_id,change_type,after_value) VALUES(${meeting.id},${created.id},${session.userId},'human_added',${tx.json({...outcome,status})})`;await tx`INSERT INTO intelligence_human_corrections(organization_id,meeting_id,run_id,outcome_id,actor_user_id,correction_type,changed_fields,model,prompt_version) VALUES(${session.organizationId},${meeting.id},${summary.runId},${created.id},${session.userId},'human_added',${["type","title","details","owner","dueDate"]},${summary.model},${summary.promptVersion})`;continue}
      await tx`UPDATE meeting_outcomes SET title = ${outcome.title}, details = ${outcome.details}, owner_user_id=${outcome.ownerUserId},owner_name = ${owner[0]?.name??null}, due_date = ${dueDate}, status = ${status}, confirmed_by = ${session.userId}, confirmed_at = now(), updated_at = now() WHERE id = ${outcome.id}`;
      await tx`INSERT INTO meeting_intelligence_revisions (meeting_id, outcome_id, actor_user_id, change_type, before_value, after_value) VALUES (${meeting.id}, ${outcome.id}, ${session.userId}, 'host_review', ${tx.json(before[0])}, ${tx.json({ ...outcome, status })})`;
      const changedFields=[before[0].title!==outcome.title?"title":"",before[0].details!==outcome.details?"details":"",before[0].owner_name!==(owner[0]?.name??null)?"owner":"",before[0].due_date!==dueDate?"dueDate":""].filter(Boolean);
      const correctionType=!outcome.accepted?"rejected":changedFields.length?"edited":"accepted";
      await tx`INSERT INTO intelligence_human_corrections(organization_id,meeting_id,run_id,outcome_id,actor_user_id,correction_type,changed_fields,model,prompt_version) VALUES(${session.organizationId},${meeting.id},${before[0].run_id},${outcome.id},${session.userId},${correctionType},${changedFields},${before[0].model},${before[0].prompt_version})`;
    }
    await tx`UPDATE meetings SET status = 'confirmed', updated_at = now() WHERE id = ${meeting.id}`;
    await tx`INSERT INTO meeting_audit_events (meeting_id, actor_user_id, event_type) VALUES (${meeting.id}, ${session.userId}, 'intelligence.confirmed')`;
  });
  const confirmedActions=await sql<Array<{id:string;title:string;details:string;dueDate:string|null;ownerEmail:string|null}>>`SELECT mo.id,mo.title,mo.details,mo.due_date::text AS "dueDate",u.email AS "ownerEmail" FROM meeting_outcomes mo LEFT JOIN users u ON u.id=mo.owner_user_id WHERE mo.meeting_id=${meeting.id} AND mo.type='action' AND mo.status='confirmed'`;
  for(const action of confirmedActions)await enqueueOrganizationEvent(session.organizationId,"action.confirmed",`action:${action.id}:confirmed`,{entityType:"action",entityId:action.id,actionTitle:action.title,title:action.title,details:action.details,dueDate:action.dueDate,recipients:action.ownerEmail?[action.ownerEmail]:[],url:`${process.env.APP_URL||"http://localhost:3000"}/actions/${action.id}`});
  await evaluateMeetingAuthority(meeting.id,session.organizationId,session.userId);
  await emitAgentEvent({organizationId:session.organizationId,eventKey:"meeting.record.confirmed",payload:{meetingId:meeting.id},actorUserId:session.userId,idempotencyKey:`meeting-confirmed:${meeting.id}`});
  return NextResponse.json({ ok: true });
}
