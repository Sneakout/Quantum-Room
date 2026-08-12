import { NextResponse } from "next/server";
import { RoomServiceClient, TrackSource } from "livekit-server-sdk";
import { z } from "zod";
import { getDatabase } from "@/lib/db";
import { getRoomService } from "@/lib/livekit-admin";
import { getAuthorizedMeeting } from "@/lib/meetings";
import { getSession } from "@/lib/session";
import { deriveMeetingPasscode, formatMeetingCode, generateMeetingCode, structuredInvitation } from "@/lib/meeting-invitations";

const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("admit"), userId: z.string().min(1) }),
  z.object({ action: z.literal("reject"), userId: z.string().min(1) }),
  z.object({ action: z.literal("admit_all") }),
  z.object({ action: z.literal("mute"), userId: z.string().min(1) }),
  z.object({ action: z.literal("mute_all") }),
  z.object({ action: z.literal("lower_all_hands") }),
  z.object({ action: z.literal("remove"), userId: z.string().min(1) }),
  z.object({ action: z.literal("promote"), userId: z.string().min(1) }),
  z.object({ action: z.literal("set_lock"), value: z.boolean() }),
  z.object({ action: z.literal("set_screen_sharing"), value: z.enum(["everyone", "host_only"]) }),
  z.object({ action: z.literal("set_microphones"), value: z.boolean() }),
  z.object({ action: z.literal("set_guest_access"), value: z.boolean() }),
  z.object({ action: z.literal("set_passcode_requirement"), value: z.boolean() }),
  z.object({ action: z.literal("regenerate_passcode") }),
]);

async function contextFor(meetingId: string) {
  const session = await getSession();
  if (!session) return { error: NextResponse.json({ error: "Sign in first." }, { status: 401 }) } as const;
  const parsed = z.string().uuid().safeParse(meetingId);
  if (!parsed.success) return { error: NextResponse.json({ error: "Invalid meeting." }, { status: 400 }) } as const;
  const meeting = await getAuthorizedMeeting(parsed.data, session);
  if (!meeting) return { error: NextResponse.json({ error: "Meeting not found." }, { status: 404 }) } as const;
  if (!(["host", "cohost"] as string[]).includes(meeting.participantRole)) return { error: NextResponse.json({ error: "Host controls are required." }, { status: 403 }) } as const;
  return { session, meeting } as const;
}

export async function GET(request: Request, context: { params: Promise<{ meetingId: string }> }) {
  const resolved = await contextFor((await context.params).meetingId);
  if ("error" in resolved) return resolved.error;
  const sql = getDatabase();
  await sql`INSERT INTO meeting_moderation_settings (meeting_id) VALUES (${resolved.meeting.id}) ON CONFLICT DO NOTHING`;
  const [settings] = await sql`SELECT waiting_room_enabled AS "waitingRoomEnabled", is_locked AS "isLocked", screen_sharing::text AS "screenSharing", participant_microphones_enabled AS "participantMicrophonesEnabled" FROM meeting_moderation_settings WHERE meeting_id = ${resolved.meeting.id}`;
  await sql`INSERT INTO meeting_guest_links(meeting_id,created_by,meeting_code) VALUES(${resolved.meeting.id},${resolved.meeting.hostId},${generateMeetingCode()}) ON CONFLICT(meeting_id) DO NOTHING`;
  const pending = await sql`SELECT mjr.user_id::text AS "userId",u.name,u.email,mjr.requested_at AS "requestedAt",false AS guest FROM meeting_join_requests mjr JOIN users u ON u.id=mjr.user_id WHERE mjr.meeting_id=${resolved.meeting.id} AND mjr.status='pending' UNION ALL SELECT 'guest:'||gs.id::text AS "userId",gs.display_name AS name,'External guest' AS email,gs.requested_at AS "requestedAt",true AS guest FROM meeting_guest_sessions gs WHERE gs.meeting_id=${resolved.meeting.id} AND gs.status='pending' ORDER BY "requestedAt"`;
  const [guestLink] = await sql<Array<{ publicId: string; enabled: boolean; meetingCode:string; requirePasscode:boolean; passcodeVersion:number }>>`SELECT public_id::text AS "publicId",enabled,meeting_code AS "meetingCode",require_passcode AS "requirePasscode",passcode_version AS "passcodeVersion" FROM meeting_guest_links WHERE meeting_id=${resolved.meeting.id}`;
  const url=`${new URL(request.url).origin}/join/${guestLink.publicId}`,passcode=guestLink.requirePasscode?deriveMeetingPasscode(guestLink.publicId,guestLink.passcodeVersion):null;
  return NextResponse.json({ settings, pending, guestAccess: { enabled: guestLink.enabled, url, meetingCode:formatMeetingCode(guestLink.meetingCode), requirePasscode:guestLink.requirePasscode, passcode, invitationText:structuredInvitation({title:resolved.meeting.title,scheduledStart:resolved.meeting.scheduledStart,url,meetingCode:guestLink.meetingCode,passcode}) } });
}

export async function POST(request: Request, context: { params: Promise<{ meetingId: string }> }) {
  const resolved = await contextFor((await context.params).meetingId);
  if ("error" in resolved) return resolved.error;
  const parsed = actionSchema.safeParse(await request.json());
  if (!parsed.success) return NextResponse.json({ error: "Invalid moderation action." }, { status: 400 });
  const { meeting, session } = resolved;
  const sql = getDatabase();
  await sql`INSERT INTO meeting_moderation_settings (meeting_id) VALUES (${meeting.id}) ON CONFLICT DO NOTHING`;
  let service: RoomServiceClient | null = null;
  const roomService = () => service ??= getRoomService();

  try {
    const action = parsed.data;
    if (action.action === "admit" || action.action === "reject") {
      const nextStatus = action.action === "admit" ? "admitted" : "rejected";
      if (action.userId.startsWith("guest:")) {
        const guestId = action.userId.slice(6);
        await sql`UPDATE meeting_guest_sessions SET status=${nextStatus},admitted_at=CASE WHEN ${nextStatus}='admitted' THEN now() ELSE admitted_at END,rejected_at=CASE WHEN ${nextStatus}='rejected' THEN now() ELSE rejected_at END WHERE meeting_id=${meeting.id} AND id=${guestId}`;
      } else await sql`UPDATE meeting_join_requests SET status=${nextStatus},decided_by=${session.userId},decided_at=now() WHERE meeting_id=${meeting.id} AND user_id=${action.userId}`;
    } else if (action.action === "admit_all") {
      await sql`UPDATE meeting_join_requests SET status = 'admitted', decided_by = ${session.userId}, decided_at = now() WHERE meeting_id = ${meeting.id} AND status = 'pending'`;
      await sql`UPDATE meeting_guest_sessions SET status='admitted',admitted_at=now() WHERE meeting_id=${meeting.id} AND status='pending'`;
    } else if (action.action === "mute") {
      await muteMicrophones(roomService(), meeting.roomName, action.userId);
    } else if (action.action === "mute_all") {
      const participants = await roomService().listParticipants(meeting.roomName);
      await Promise.all(participants.filter((p) => p.identity !== session.userId).map((p) => muteMicrophones(roomService(), meeting.roomName, p.identity)));
    } else if (action.action === "lower_all_hands") {
      const participants = await roomService().listParticipants(meeting.roomName);
      await Promise.all(participants.map((participant) => roomService().updateParticipant(meeting.roomName, participant.identity, { attributes: { ...participant.attributes, handRaised: "false" } })));
    } else if (action.action === "remove") {
      if (action.userId === meeting.hostId) return NextResponse.json({ error: "The meeting host cannot be removed." }, { status: 400 });
      await roomService().removeParticipant(meeting.roomName, action.userId, { revokeTokenTs: BigInt(Math.floor(Date.now() / 1000)) });
      if(action.userId.startsWith("guest:")) await sql`UPDATE meeting_guest_sessions SET status='rejected',rejected_at=now() WHERE meeting_id=${meeting.id} AND id=${action.userId.slice(6)}`;
      else await sql`INSERT INTO meeting_join_requests (meeting_id, organization_id, user_id, status, decided_by, decided_at) VALUES (${meeting.id}, ${session.organizationId}, ${action.userId}, 'rejected', ${session.userId}, now()) ON CONFLICT (meeting_id, user_id) DO UPDATE SET status = 'rejected', decided_by = EXCLUDED.decided_by, decided_at = now()`;
    } else if (action.action === "promote") {
      if(action.userId.startsWith("guest:")) return NextResponse.json({error:"Guests cannot be promoted to co-host."},{status:400});
      await sql`UPDATE meeting_participants SET role = 'cohost' WHERE meeting_id = ${meeting.id} AND user_id = ${action.userId} AND role = 'participant'`;
      await roomService().updateParticipant(meeting.roomName, action.userId, { attributes: { role: "cohost" }, permission: publishingPermission(true, true) });
    } else if (action.action === "set_lock") {
      await sql`UPDATE meeting_moderation_settings SET is_locked = ${action.value}, updated_by = ${session.userId}, updated_at = now() WHERE meeting_id = ${meeting.id}`;
    } else if (action.action === "set_screen_sharing") {
      await sql`UPDATE meeting_moderation_settings SET screen_sharing = ${action.value}, updated_by = ${session.userId}, updated_at = now() WHERE meeting_id = ${meeting.id}`;
      await applyParticipantPermissions(roomService(), meeting.roomName, meeting.id);
    } else if (action.action === "set_microphones") {
      await sql`UPDATE meeting_moderation_settings SET participant_microphones_enabled = ${action.value}, updated_by = ${session.userId}, updated_at = now() WHERE meeting_id = ${meeting.id}`;
      if (!action.value) { const participants = await roomService().listParticipants(meeting.roomName); await Promise.all(participants.filter((p) => p.identity !== session.userId).map((p) => muteMicrophones(roomService(), meeting.roomName, p.identity))); }
      await applyParticipantPermissions(roomService(), meeting.roomName, meeting.id);
    } else if (action.action === "set_guest_access") {
      await sql`INSERT INTO meeting_guest_links(meeting_id,created_by,meeting_code,enabled) VALUES(${meeting.id},${meeting.hostId},${generateMeetingCode()},${action.value}) ON CONFLICT(meeting_id) DO UPDATE SET enabled=excluded.enabled,updated_at=now()`;
    } else if (action.action === "set_passcode_requirement") {
      await sql`UPDATE meeting_guest_links SET require_passcode=${action.value},updated_at=now() WHERE meeting_id=${meeting.id}`;
    } else if (action.action === "regenerate_passcode") {
      await sql`UPDATE meeting_guest_links SET passcode_version=passcode_version+1,require_passcode=true,updated_at=now() WHERE meeting_id=${meeting.id}`;
    }
    await sql`INSERT INTO meeting_audit_events (meeting_id, actor_user_id, event_type, details) VALUES (${meeting.id}, ${session.userId}, 'moderation.action', ${sql.json(parsed.data)})`;
    return NextResponse.json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Moderation action failed.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}

async function muteMicrophones(service: RoomServiceClient, room: string, identity: string) {
  const participant = await service.getParticipant(room, identity);
  await Promise.all(participant.tracks.filter((track) => track.source === TrackSource.MICROPHONE).map((track) => service.mutePublishedTrack(room, identity, track.sid, true)));
}
function publishingPermission(microphones: boolean, screen: boolean) { return { canPublish: true, canSubscribe: true, canPublishData: true, canPublishSources: [TrackSource.CAMERA, ...(microphones ? [TrackSource.MICROPHONE] : []), ...(screen ? [TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO] : [])] }; }
async function applyParticipantPermissions(service: RoomServiceClient, room: string, meetingId: string) {
  const sql = getDatabase();
  const [settings] = await sql<Array<{ screenSharing: string; microphonesEnabled: boolean }>>`SELECT screen_sharing::text AS "screenSharing", participant_microphones_enabled AS "microphonesEnabled" FROM meeting_moderation_settings WHERE meeting_id = ${meetingId}`;
  const roles = await sql<Array<{ userId: string; role: string }>>`SELECT user_id AS "userId", role::text FROM meeting_participants WHERE meeting_id = ${meetingId}`;
  const roleMap = new Map(roles.map((row) => [row.userId, row.role]));
  const participants = await service.listParticipants(room);
  await Promise.all(participants.map((participant) => { const moderator = ["host", "cohost"].includes(roleMap.get(participant.identity) ?? ""); return service.updateParticipant(room, participant.identity, { permission: publishingPermission(moderator || settings.microphonesEnabled, moderator || settings.screenSharing === "everyone") }); }));
}
