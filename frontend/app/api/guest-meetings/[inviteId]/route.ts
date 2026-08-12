import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { AccessToken, TrackSource } from "livekit-server-sdk";
import { z } from "zod";
import { getDatabase } from "@/lib/db";
import { deriveMeetingPasscode, formatMeetingCode } from "@/lib/meeting-invitations";
import { consumeRateLimit, requestClientAddress } from "@/lib/rate-limit";

const joinSchema = z.object({
  action: z.literal("join"),
  guestToken: z.string().min(32).optional(),
  name: z.string().trim().min(2).max(80).optional(),
  transcriptionConsent: z.boolean().optional(),
  recordingConsent: z.boolean().optional(),
  policyVersion: z.string().trim().min(1).max(40).optional(),
  passcode: z.string().trim().max(20).optional(),
});
const attendanceSchema = z.object({
  action: z.literal("attendance"),
  guestToken: z.string().min(32),
  eventType: z.enum(["joined", "left", "reconnected"]),
  connectionId: z.string().max(100).optional(),
  metadata: z.record(z.string(), z.string()).optional(),
});
const requestSchema = z.discriminatedUnion("action", [joinSchema, attendanceSchema]);
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

async function publicMeeting(inviteId: string) {
  const parsed = z.string().uuid().safeParse(inviteId);
  if (!parsed.success) return null;
  const sql = getDatabase();
  const [meeting] = await sql<Array<{
    id: string; organizationId: string; title: string; roomName: string; status: string;
    policyVersion: string; enabled: boolean; waitingRoomEnabled: boolean; isLocked: boolean;
    screenSharing: string; microphonesEnabled: boolean; recordingActive: boolean; publicId:string; meetingCode:string; requirePasscode:boolean; passcodeVersion:number;
  }>>`
    SELECT m.id,m.organization_id AS "organizationId",m.title,m.room_name AS "roomName",m.status::text,
      m.consent_policy_version AS "policyVersion",gl.enabled,gl.public_id::text AS "publicId",gl.meeting_code AS "meetingCode",gl.require_passcode AS "requirePasscode",gl.passcode_version AS "passcodeVersion",
      COALESCE(ms.waiting_room_enabled,true) AS "waitingRoomEnabled",
      COALESCE(ms.is_locked,false) AS "isLocked",
      COALESCE(ms.screen_sharing::text,'everyone') AS "screenSharing",
      COALESCE(ms.participant_microphones_enabled,true) AS "microphonesEnabled",
      EXISTS(SELECT 1 FROM meeting_recordings mr WHERE mr.meeting_id=m.id AND mr.status IN ('starting','recording')) AS "recordingActive"
    FROM meeting_guest_links gl JOIN meetings m ON m.id=gl.meeting_id
    LEFT JOIN meeting_moderation_settings ms ON ms.meeting_id=m.id
    WHERE gl.public_id=${parsed.data} AND m.deleted_at IS NULL`;
  return meeting ?? null;
}

export async function GET(_request: Request, context: { params: Promise<{ inviteId: string }> }) {
  const meeting = await publicMeeting((await context.params).inviteId);
  if (!meeting || !meeting.enabled) return NextResponse.json({ error: "This guest link is unavailable." }, { status: 404 });
  if (["processing", "review_required", "confirmed", "archived"].includes(meeting.status)) return NextResponse.json({ error: "This meeting has ended." }, { status: 410 });
  return NextResponse.json({ title: meeting.title, meetingCode:formatMeetingCode(meeting.meetingCode), requirePasscode:meeting.requirePasscode, policyVersion: meeting.policyVersion, recordingActive: meeting.recordingActive });
}

export async function POST(request: Request, context: { params: Promise<{ inviteId: string }> }) {
  const meeting = await publicMeeting((await context.params).inviteId);
  if (!meeting || !meeting.enabled) return NextResponse.json({ error: "This guest link is unavailable." }, { status: 404 });
  if (["processing", "review_required", "confirmed", "archived"].includes(meeting.status)) return NextResponse.json({ error: "This meeting has ended." }, { status: 410 });
  const parsed = requestSchema.safeParse(await request.json());
  if (!parsed.success) return NextResponse.json({ error: "The guest join request is invalid." }, { status: 400 });
  const sql = getDatabase();

  if (parsed.data.action === "attendance") {
    const [guest] = await sql<Array<{ id: string }>>`SELECT id FROM meeting_guest_sessions WHERE meeting_id=${meeting.id} AND token_hash=${digest(parsed.data.guestToken)} AND expires_at>now()`;
    if (!guest) return NextResponse.json({ error: "Guest session expired." }, { status: 401 });
    await sql`INSERT INTO meeting_guest_attendance_events(meeting_id,guest_session_id,event_type,connection_id,metadata) VALUES(${meeting.id},${guest.id},${parsed.data.eventType},${parsed.data.connectionId ?? null},${sql.json(parsed.data.metadata ?? {})})`;
    return NextResponse.json({ ok: true });
  }

  let guestToken = parsed.data.guestToken;
  let guest: { id: string; displayName: string; status: string; recordingConsented: boolean } | undefined;
  if (guestToken) {
    [guest] = await sql<Array<{ id: string; displayName: string; status: string; recordingConsented: boolean }>>`
      SELECT id,display_name AS "displayName",status::text,recording_consented_at IS NOT NULL AS "recordingConsented"
      FROM meeting_guest_sessions WHERE meeting_id=${meeting.id} AND token_hash=${digest(guestToken)} AND expires_at>now()`;
  } else {
    if (meeting.isLocked) return NextResponse.json({ error: "This meeting is locked. New guests cannot enter." }, { status: 423 });
    if (!parsed.data.name || !parsed.data.transcriptionConsent || !parsed.data.policyVersion) return NextResponse.json({ error: "Your name and transcription consent are required." }, { status: 400 });
    if (meeting.requirePasscode) {
      const passcodeLimit=await consumeRateLimit({scope:"guest-passcode",identifier:`${meeting.publicId}:${requestClientAddress(request.headers)}`,limit:8,windowSeconds:600});
      if(!passcodeLimit.allowed)return NextResponse.json({error:"Too many passcode attempts. Wait before trying again."},{status:429,headers:{"Retry-After":String(passcodeLimit.retryAfter)}});
      const expected=deriveMeetingPasscode(meeting.publicId,meeting.passcodeVersion),provided=(parsed.data.passcode??"").toUpperCase();
      const valid=provided.length===expected.length&&timingSafeEqual(Buffer.from(provided),Buffer.from(expected));
      if(!valid)return NextResponse.json({error:"The meeting passcode is incorrect."},{status:403});
    }
    if (meeting.recordingActive && !parsed.data.recordingConsent) return NextResponse.json({ error: "Recording consent is required while this meeting is being recorded." }, { status: 403 });
    guestToken = randomBytes(32).toString("base64url");
    const initialStatus = meeting.waitingRoomEnabled ? "pending" : "admitted";
    [guest] = await sql<Array<{ id: string; displayName: string; status: string; recordingConsented: boolean }>>`
      INSERT INTO meeting_guest_sessions(meeting_id,display_name,token_hash,status,transcription_consented_at,recording_consented_at,policy_version,expires_at)
      VALUES(${meeting.id},${parsed.data.name},${digest(guestToken)},${initialStatus},now(),${parsed.data.recordingConsent ? new Date() : null},${parsed.data.policyVersion},now()+interval '24 hours')
      RETURNING id,display_name AS "displayName",status::text,recording_consented_at IS NOT NULL AS "recordingConsented"`;
    await sql`INSERT INTO meeting_audit_events(meeting_id,event_type,details) VALUES(${meeting.id},'guest.requested',${sql.json({ guestSessionId: guest.id, displayName: guest.displayName })})`;
  }
  if (!guest || !guestToken) return NextResponse.json({ error: "Guest session expired. Reopen the meeting link." }, { status: 401 });
  if (guest.status === "rejected") return NextResponse.json({ error: "The host did not admit you to this meeting." }, { status: 403 });
  if (meeting.isLocked && guest.status !== "admitted") return NextResponse.json({ error: "This meeting is locked. New guests cannot enter." }, { status: 423 });
  if (guest.status !== "admitted") return NextResponse.json({ waiting: true, guestToken, message: "The host has been notified and can admit you now." }, { status: 202 });
  if (meeting.recordingActive && !guest.recordingConsented) return NextResponse.json({ error: "Recording consent is required. Reopen the link to consent and join." }, { status: 403 });

  const apiKey = process.env.LIVEKIT_API_KEY, apiSecret = process.env.LIVEKIT_API_SECRET, serverUrl = process.env.LIVEKIT_URL;
  if (!apiKey || !apiSecret || !serverUrl) return NextResponse.json({ error: "The meeting service is not configured." }, { status: 503 });
  const identity = `guest:${guest.id}`;
  const token = new AccessToken(apiKey, apiSecret, { identity, name: guest.displayName, ttl: "2h", metadata: JSON.stringify({ meetingId: meeting.id, role: "guest", guest: true }) });
  token.addGrant({ room: meeting.roomName, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: true, canPublishSources: [TrackSource.CAMERA, ...(meeting.microphonesEnabled ? [TrackSource.MICROPHONE] : []), ...(meeting.screenSharing === "everyone" ? [TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO] : [])] });
  await sql`UPDATE meeting_guest_sessions SET last_seen_at=now() WHERE id=${guest.id}`;
  await sql`UPDATE meetings SET status='live',actual_start=COALESCE(actual_start,now()) WHERE id=${meeting.id} AND status='scheduled'`;
  return NextResponse.json({ token: await token.toJwt(), serverUrl, participantName: guest.displayName, guestToken, meetingId: meeting.id });
}
