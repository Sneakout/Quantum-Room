import { notFound } from "next/navigation";
import { GuestMeetingRoom } from "@/components/guest-meeting-room";
import { getDatabase } from "@/lib/db";

export default async function GuestJoinPage({ params }: { params: Promise<{ inviteId: string }> }) {
  const { inviteId } = await params;
  const sql = getDatabase();
  const [meeting] = await sql<Array<{ title: string; meetingCode:string; requirePasscode:boolean }>>`SELECT m.title,gl.meeting_code AS "meetingCode",gl.require_passcode AS "requirePasscode" FROM meeting_guest_links gl JOIN meetings m ON m.id=gl.meeting_id WHERE gl.public_id::text=${inviteId} AND gl.enabled AND m.deleted_at IS NULL`;
  if (!meeting) notFound();
  return <GuestMeetingRoom inviteId={inviteId} meetingTitle={meeting.title} meetingCode={meeting.meetingCode.replace(/(\d{3})(\d{3})(\d{3})/,"$1 $2 $3")} requirePasscode={meeting.requirePasscode} />;
}
