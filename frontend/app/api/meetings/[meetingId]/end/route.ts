import { NextResponse } from "next/server";
import { z } from "zod";
import { EgressClient, RoomServiceClient } from "livekit-server-sdk";
import { getDatabase } from "@/lib/db";
import { getAuthorizedMeeting } from "@/lib/meetings";
import { getSession } from "@/lib/session";
import { enqueueOrganizationEvent } from "@/lib/integrations";

export async function POST(request: Request, context: { params: Promise<{ meetingId: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const parsed = z.string().uuid().safeParse((await context.params).meetingId);
  if (!parsed.success) return NextResponse.json({ error: "Invalid meeting." }, { status: 400 });
  const meeting = await getAuthorizedMeeting(parsed.data, session);
  if (!meeting) return NextResponse.json({ error: "Meeting not found." }, { status: 404 });
  if (meeting.hostId !== session.userId) return NextResponse.json({ error: "Only the host can end this meeting." }, { status: 403 });
  const sql = getDatabase();
  const body=await request.json().catch(()=>({})) as {force?:boolean};
  if(!body.force){const unresolved=await sql<Array<{id:string;title:string;type:string}>>`SELECT id,title,type::text FROM live_intelligence_items WHERE meeting_id=${meeting.id} AND status IN ('forming','reopened') AND type IN ('decision','action','question','risk','unresolved') ORDER BY detected_at`;if(unresolved.length)return NextResponse.json({error:"Review what remains unresolved before ending.",unresolved},{status:409})}
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  const configuredUrl = process.env.LIVEKIT_URL;
  if (apiKey && apiSecret && configuredUrl) {
    const serviceUrl = configuredUrl.replace(/^ws:/, "http:").replace(/^wss:/, "https:");
    const roomService = new RoomServiceClient(serviceUrl, apiKey, apiSecret);
    const egress = new EgressClient(serviceUrl, apiKey, apiSecret);
    try {
      const active = await sql<Array<{ id:string; egressId:string }>>`SELECT id,egress_id AS "egressId" FROM meeting_recordings WHERE meeting_id=${meeting.id} AND status IN ('starting','recording')`;
      for (const recording of active) { await egress.stopEgress(recording.egressId); await sql`UPDATE meeting_recordings SET status='processing',stopped_by=${session.userId},stopped_at=now() WHERE id=${recording.id}`; }
      await roomService.deleteRoom(meeting.roomName);
    } catch (error) {
      console.warn("LiveKit room was already closed or unavailable.", error);
    }
  }
  await sql.begin(async (tx) => {
    await tx`UPDATE meetings SET status = 'processing', actual_end = now(), updated_at = now() WHERE id = ${meeting.id}`;
    await tx`INSERT INTO meeting_audit_events (meeting_id, actor_user_id, event_type) VALUES (${meeting.id}, ${session.userId}, 'meeting.ended')`;
  });
  await enqueueOrganizationEvent(session.organizationId,"meeting.ended",`meeting:${meeting.id}:ended`,{meetingId:meeting.id,title:`Meeting ended: ${meeting.title}`,url:`${process.env.APP_URL||"http://localhost:3000"}/meetings/${meeting.id}`,message:"The meeting record is being prepared for human review."});
  return NextResponse.json({ status: "processing" });
}
