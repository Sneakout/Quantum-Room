import { NextResponse } from "next/server";
import { z } from "zod";
import { getDatabase } from "@/lib/db";
import { generateMeetingIntelligence } from "@/lib/intelligence";
import { getAuthorizedMeeting } from "@/lib/meetings";
import { getSession } from "@/lib/session";

const paramsSchema = z.object({ meetingId: z.string().uuid() });

export async function GET(_request: Request, context: { params: Promise<{ meetingId: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const parsed = paramsSchema.safeParse(await context.params);
  if (!parsed.success) return NextResponse.json({ error: "Invalid meeting." }, { status: 400 });
  const meeting = await getAuthorizedMeeting(parsed.data.meetingId, session);
  if (!meeting) return NextResponse.json({ error: "Meeting not found." }, { status: 404 });
  const sql = getDatabase();
  const summaries = await sql<Array<{ summaryText: string; status: string }>>`SELECT summary_text AS "summaryText", status::text FROM meeting_summaries WHERE meeting_id = ${meeting.id}`;
  const outcomes = await sql<Array<{ id: string; type: string; title: string; details: string; ownerName: string | null; dueDate: string | null; confidence: number; status: string; evidence: unknown }>>`
    SELECT mo.id, mo.type::text, mo.title, mo.details, mo.owner_user_id AS "ownerUserId", mo.owner_name AS "ownerName",
      mo.due_date::text AS "dueDate", mo.confidence, mo.status::text,
      COALESCE(json_agg(json_build_object('segmentId', ts.id, 'speakerName', u.name, 'text', ts.text, 'startTimeMs', ts.start_time_ms::text)
        ORDER BY ts.start_time_ms) FILTER (WHERE ts.id IS NOT NULL), '[]') AS evidence
    FROM meeting_outcomes mo
    LEFT JOIN meeting_outcome_evidence moe ON moe.outcome_id = mo.id
    LEFT JOIN transcript_segments ts ON ts.id = moe.transcript_segment_id
    LEFT JOIN users u ON u.id = ts.speaker_user_id
    WHERE mo.meeting_id = ${meeting.id} AND mo.status <> 'rejected'
    GROUP BY mo.id ORDER BY mo.sort_order, mo.created_at
  `;
  const transcript = await sql<Array<{ id: string; speakerName: string; text: string; startTimeMs: string }>>`
    SELECT ts.id, u.name AS "speakerName", ts.text, ts.start_time_ms::text AS "startTimeMs"
    FROM transcript_segments ts JOIN users u ON u.id = ts.speaker_user_id
    WHERE ts.meeting_id = ${meeting.id} ORDER BY ts.start_time_ms, ts.sequence_number`;
  await sql`INSERT INTO meeting_access_events(meeting_id,actor_user_id,resource_type,action) VALUES(${meeting.id},${session.userId},'meeting_record','view')`;
  const members=await sql`SELECT u.id,u.name FROM organization_memberships om JOIN users u ON u.id=om.user_id WHERE om.organization_id=${session.organizationId} ORDER BY u.name`;
  return NextResponse.json({ meeting: { id: meeting.id, title: meeting.title, status: meeting.status, isHost: meeting.hostId === session.userId }, summary: summaries[0] ?? null, outcomes, transcript, members });
}

export async function POST(_request: Request, context: { params: Promise<{ meetingId: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const parsed = paramsSchema.safeParse(await context.params);
  if (!parsed.success) return NextResponse.json({ error: "Invalid meeting." }, { status: 400 });
  const meeting = await getAuthorizedMeeting(parsed.data.meetingId, session);
  if (!meeting) return NextResponse.json({ error: "Meeting not found." }, { status: 404 });
  if (meeting.hostId !== session.userId) return NextResponse.json({ error: "Only the host can generate the meeting record." }, { status: 403 });
  try {
    await generateMeetingIntelligence(meeting.id, session);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Meeting analysis failed." }, { status: 503 });
  }
}
