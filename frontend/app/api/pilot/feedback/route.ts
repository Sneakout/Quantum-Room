import { NextResponse } from "next/server";
import { z } from "zod";
import { getDatabase } from "@/lib/db";
import { getSession } from "@/lib/session";
const schema = z.object({
  meetingId: z.string().uuid().nullable(),
  meetingQuality: z.number().int().min(1).max(5),
  transcriptQuality: z.number().int().min(1).max(5),
  trustScore: z.number().int().min(1).max(5),
  useAgain: z.boolean(),
  issueCategory: z.enum([
    "none",
    "join",
    "audio_video",
    "transcript",
    "intelligence",
    "agents",
    "privacy",
    "other",
  ]),
  comment: z.string().max(3000),
});
export async function POST(request: Request) {
  const s = await getSession();
  if (!s)
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  const p = schema.safeParse(await request.json());
  if (!p.success)
    return NextResponse.json({ error: "Invalid feedback." }, { status: 400 });
  const d = p.data,
    sql = getDatabase();
  if (d.meetingId) {
    const [meeting] =
      await sql`SELECT id FROM meetings WHERE id=${d.meetingId} AND organization_id=${s.organizationId}`;
    if (!meeting)
      return NextResponse.json(
        { error: "Meeting not found." },
        { status: 404 },
      );
  }
  await sql`INSERT INTO pilot_feedback(organization_id,user_id,meeting_id,meeting_quality,transcript_quality,trust_score,use_again,issue_category,comment) VALUES(${s.organizationId},${s.userId},${d.meetingId},${d.meetingQuality},${d.transcriptQuality},${d.trustScore},${d.useAgain},${d.issueCategory},${d.comment})`;
  return NextResponse.json({ ok: true }, { status: 201 });
}
