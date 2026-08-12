import { NextResponse } from "next/server";
import {
  authorityReport,
  evaluateMeetingAuthority,
} from "@/lib/authority-reasoning";
import { getDatabase } from "@/lib/db";
import { getSession } from "@/lib/session";
async function access(meetingId: string) {
  const s = await getSession();
  if (!s) return null;
  const sql = getDatabase();
  const [m] =
    await sql`SELECT 1 FROM meetings m LEFT JOIN meeting_participants mp ON mp.meeting_id=m.id AND mp.user_id=${s.userId} WHERE m.id=${meetingId} AND m.organization_id=${s.organizationId} AND (m.host_id=${s.userId} OR mp.user_id IS NOT NULL OR ${s.role} IN ('owner','admin'))`;
  return m ? s : null;
}
export async function GET(
  _: Request,
  { params }: { params: Promise<{ meetingId: string }> },
) {
  const { meetingId } = await params,
    s = await access(meetingId);
  if (!s)
    return NextResponse.json(
      { error: "Meeting access required." },
      { status: 403 },
    );
  return NextResponse.json({
    evaluations: await authorityReport(meetingId, s.organizationId),
  });
}
export async function POST(
  _: Request,
  { params }: { params: Promise<{ meetingId: string }> },
) {
  const { meetingId } = await params,
    s = await access(meetingId);
  if (!s)
    return NextResponse.json(
      { error: "Meeting access required." },
      { status: 403 },
    );
  return NextResponse.json(
    await evaluateMeetingAuthority(meetingId, s.organizationId, s.userId),
  );
}
