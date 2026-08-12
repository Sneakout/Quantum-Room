import { NextResponse } from "next/server";
import { z } from "zod";
import { getDatabase } from "@/lib/db";
import { getAuthorizedMeeting } from "@/lib/meetings";
import { getSession } from "@/lib/session";

const paramsSchema = z.object({ meetingId: z.string().uuid() });

export async function POST(
  request: Request,
  context: { params: Promise<{ meetingId: string }> },
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const parsed = paramsSchema.safeParse(await context.params);
  if (!parsed.success) return NextResponse.json({ error: "Invalid meeting." }, { status: 400 });

  const meeting = await getAuthorizedMeeting(parsed.data.meetingId, session);
  if (!meeting) return NextResponse.json({ error: "Meeting not found." }, { status: 404 });

  const sql = getDatabase();
  const body = await request.json().catch(() => ({})) as { transcription?: boolean; recording?: boolean; policyVersion?: string };
  const policyVersion = body.policyVersion ?? "v2";
  const kinds = [body.transcription !== false ? "transcription" : null, body.recording ? "recording" : null].filter(Boolean) as Array<"transcription"|"recording">;
  if (!kinds.includes("transcription")) return NextResponse.json({ error: "Transcription consent is required to enter this meeting." }, { status: 400 });
  for (const kind of kinds) {
  await sql`
    INSERT INTO meeting_consents (meeting_id, user_id, policy_version, consent_kind)
    VALUES (${meeting.id}, ${session.userId}, ${policyVersion}, ${kind})
    ON CONFLICT (meeting_id, user_id, policy_version, consent_kind)
    DO UPDATE SET consented_at = now(), withdrawn_at = NULL
  `;
  await sql`
    INSERT INTO meeting_audit_events (meeting_id, actor_user_id, event_type, details)
    VALUES (${meeting.id}, ${session.userId}, 'consent.granted', ${sql.json({ kind, policyVersion })})
  `;
  }
  return NextResponse.json({ ok: true });
}

export async function DELETE(request: Request, context: { params: Promise<{ meetingId: string }> }) {
  const session=await getSession(); if(!session)return NextResponse.json({error:"Sign in first."},{status:401});
  const parsed=paramsSchema.safeParse(await context.params); if(!parsed.success)return NextResponse.json({error:"Invalid meeting."},{status:400});
  const meeting=await getAuthorizedMeeting(parsed.data.meetingId,session); if(!meeting)return NextResponse.json({error:"Meeting not found."},{status:404});
  const kind=(await request.json().catch(()=>({}))) as {kind?:"recording"|"transcription"}; if(!kind.kind)return NextResponse.json({error:"Consent kind is required."},{status:400});
  const sql=getDatabase(); await sql`UPDATE meeting_consents SET withdrawn_at=now() WHERE meeting_id=${meeting.id} AND user_id=${session.userId} AND consent_kind=${kind.kind} AND withdrawn_at IS NULL`;
  await sql`INSERT INTO meeting_audit_events(meeting_id,actor_user_id,event_type,details) VALUES(${meeting.id},${session.userId},'consent.withdrawn',${sql.json({kind:kind.kind})})`;
  return NextResponse.json({ok:true,leaveRequired:true});
}
