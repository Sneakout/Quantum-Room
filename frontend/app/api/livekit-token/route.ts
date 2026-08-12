import { NextResponse } from "next/server";
import { AccessToken, TrackSource } from "livekit-server-sdk";
import { z } from "zod";
import { getDatabase } from "@/lib/db";
import { getAuthorizedMeeting } from "@/lib/meetings";
import { getSession } from "@/lib/session";

const requestSchema = z.object({ meetingId: z.string().uuid() });

export async function POST(request: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  }

  const parsed = requestSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid meeting." }, { status: 400 });
  }

  const meeting = await getAuthorizedMeeting(parsed.data.meetingId, session);
  if (!meeting) {
    return NextResponse.json({ error: "You are not invited to this meeting." }, { status: 403 });
  }

  const sql = getDatabase();
  await sql`INSERT INTO meeting_moderation_settings (meeting_id) VALUES (${meeting.id}) ON CONFLICT DO NOTHING`;
  const [settings] = await sql<Array<{ waitingRoomEnabled: boolean; isLocked: boolean; screenSharing: string; microphonesEnabled: boolean }>>`
    SELECT waiting_room_enabled AS "waitingRoomEnabled", is_locked AS "isLocked",
      screen_sharing::text AS "screenSharing", participant_microphones_enabled AS "microphonesEnabled"
    FROM meeting_moderation_settings WHERE meeting_id = ${meeting.id}`;
  const moderator = meeting.participantRole === "host" || meeting.participantRole === "cohost";
  if (!moderator && settings.waitingRoomEnabled) {
    const [joinRequest] = await sql<Array<{ status: string }>>`
      INSERT INTO meeting_join_requests (meeting_id, organization_id, user_id)
      VALUES (${meeting.id}, ${session.organizationId}, ${session.userId})
      ON CONFLICT (meeting_id, user_id) DO UPDATE SET requested_at = CASE WHEN meeting_join_requests.status = 'pending' THEN meeting_join_requests.requested_at ELSE now() END
      RETURNING status::text`;
    if (joinRequest.status === "rejected") return NextResponse.json({ error: "The host did not admit you to this meeting." }, { status: 403 });
    if (settings.isLocked && joinRequest.status !== "admitted") return NextResponse.json({ error: "This meeting is locked. New participants cannot enter." }, { status: 423 });
    if (joinRequest.status !== "admitted") return NextResponse.json({ waiting: true, message: "The host has been notified. You’ll enter when admitted." }, { status: 202 });
  } else if (!moderator && settings.isLocked) {
    return NextResponse.json({ error: "This meeting is locked. New participants cannot enter." }, { status: 423 });
  }
  const consent = await sql`
    SELECT id FROM meeting_consents
    WHERE meeting_id = ${meeting.id}
      AND user_id = ${session.userId}
      AND consent_kind = 'transcription'
      AND withdrawn_at IS NULL
    LIMIT 1
  `;
  if (consent.length === 0) {
    return NextResponse.json({ error: "Consent is required before joining." }, { status: 403 });
  }
  const activeRecording = await sql`SELECT id FROM meeting_recordings WHERE meeting_id=${meeting.id} AND status IN ('starting','recording') LIMIT 1`;
  if (activeRecording.length) {
    const recordingConsent = await sql`SELECT id FROM meeting_consents WHERE meeting_id=${meeting.id} AND user_id=${session.userId} AND consent_kind='recording' AND withdrawn_at IS NULL LIMIT 1`;
    if (!recordingConsent.length) return NextResponse.json({ error: "This meeting is being recorded. Recording consent is required before joining." }, { status: 403 });
  }

  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  const serverUrl = process.env.LIVEKIT_URL;
  if (!apiKey || !apiSecret || !serverUrl) {
    return NextResponse.json(
      { error: "LiveKit is not configured. Check frontend/.env.local." },
      { status: 503 },
    );
  }

  const token = new AccessToken(apiKey, apiSecret, {
    identity: session.userId,
    name: session.displayName,
    ttl: "2h",
    metadata: JSON.stringify({
      organizationId: session.organizationId,
      meetingId: meeting.id,
      role: meeting.participantRole,
    }),
  });
  token.addGrant({
    room: meeting.roomName,
    roomJoin: true,
    canPublish: true,
    canSubscribe: true,
    canPublishData: true,
    canPublishSources: [
      TrackSource.CAMERA,
      ...(moderator || settings.microphonesEnabled ? [TrackSource.MICROPHONE] : []),
      ...(moderator || settings.screenSharing === "everyone" ? [TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO] : []),
    ],
  });

  await sql.begin(async (transaction) => {
    await transaction`
      UPDATE meeting_participants
      SET invitation_status = 'accepted', responded_at = COALESCE(responded_at, now())
      WHERE meeting_id = ${meeting.id} AND user_id = ${session.userId}
    `;
    await transaction`
      UPDATE meetings SET status = 'live', actual_start = COALESCE(actual_start, now())
      WHERE id = ${meeting.id} AND status = 'scheduled'
    `;
  });

  return NextResponse.json({
    token: await token.toJwt(),
    serverUrl,
    participantName: session.displayName,
  });
}
