import { NextResponse } from "next/server";
import { z } from "zod";
import { getDatabase } from "@/lib/db";
import { getAuthorizedMeeting } from "@/lib/meetings";
import { getSession } from "@/lib/session";

const requestSchema = z.object({
  eventType: z.enum(["joined", "left", "reconnected"]),
  connectionId: z.string().uuid(),
  metadata: z.record(z.string(), z.string()).optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ meetingId: string }> },
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const { meetingId } = await context.params;
  const parsed = requestSchema.safeParse(await request.json());
  if (!z.string().uuid().safeParse(meetingId).success || !parsed.success) {
    return NextResponse.json({ error: "Invalid event." }, { status: 400 });
  }
  const meeting = await getAuthorizedMeeting(meetingId, session);
  if (!meeting) return NextResponse.json({ error: "Meeting not found." }, { status: 404 });

  const sql = getDatabase();
  await sql`
    INSERT INTO attendance_events (meeting_id, user_id, event_type, connection_id, metadata)
    VALUES (${meeting.id}, ${session.userId}, ${parsed.data.eventType}, ${parsed.data.connectionId}, ${sql.json(parsed.data.metadata ?? {})})
    ON CONFLICT (meeting_id, user_id, connection_id, event_type)
      WHERE connection_id IS NOT NULL DO NOTHING
  `;
  return NextResponse.json({ ok: true });
}
