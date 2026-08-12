import { notFound, redirect } from "next/navigation";
import { MeetingRoom } from "@/components/meeting-room";
import { MeetingRecord } from "@/components/meeting-record";
import { getAuthorizedMeeting } from "@/lib/meetings";
import { getSession } from "@/lib/session";
import { getDatabase } from "@/lib/db";

export default async function MeetingPage({
  params,
}: {
  params: Promise<{ meetingId: string }>;
}) {
  const session = await getSession();
  if (!session) redirect("/");
  const { meetingId } = await params;
  const meeting = await getAuthorizedMeeting(meetingId, session);
  if (!meeting) notFound();

  if (["processing", "review_required", "confirmed", "archived"].includes(meeting.status)) {
    return <MeetingRecord meetingId={meeting.id} />;
  }
  const sql=getDatabase();const carriedCommitments=await sql<Array<{id:string;title:string;ownerName:string|null;dueDate:string|null;sourceMeetingTitle:string}>>`SELECT mo.id,mo.title,u.name AS "ownerName",mo.due_date::text AS "dueDate",source.title AS "sourceMeetingTitle" FROM action_carry_forwards cf JOIN meeting_outcomes mo ON mo.id=cf.outcome_id JOIN meetings source ON source.id=cf.source_meeting_id LEFT JOIN users u ON u.id=mo.owner_user_id WHERE cf.target_meeting_id=${meeting.id} AND mo.status='confirmed' ORDER BY mo.due_date NULLS LAST`;

  return (
    <MeetingRoom
      meetingId={meeting.id}
      meetingTitle={meeting.title}
      participantName={session.displayName}
      isHost={meeting.hostId === session.userId}
      canModerate={meeting.participantRole === "host" || meeting.participantRole === "cohost"}
      carriedCommitments={carriedCommitments}
    />
  );
}
