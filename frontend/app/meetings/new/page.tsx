import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { CreateMeetingForm } from "@/components/create-meeting-form";
import { getSession } from "@/lib/session";
import { getDatabase } from "@/lib/db";

export default async function NewMeetingPage() {
  const session = await getSession();
  if (!session) redirect("/");
  const sql=getDatabase(),elevated=["owner","admin","department_admin"].includes(session.role);const commitments=await sql<Array<{id:string;title:string;ownerName:string|null;dueDate:string|null}>>`SELECT mo.id,mo.title,u.name AS "ownerName",mo.due_date::text AS "dueDate" FROM meeting_outcomes mo LEFT JOIN users u ON u.id=mo.owner_user_id LEFT JOIN meeting_participants access ON access.meeting_id=mo.meeting_id AND access.user_id=${session.userId} WHERE mo.organization_id=${session.organizationId} AND mo.type='action' AND mo.status='confirmed' AND (${elevated} OR mo.owner_user_id=${session.userId} OR access.user_id IS NOT NULL) ORDER BY mo.due_date NULLS LAST LIMIT 20`;

  return (
    <AppShell displayName={session.displayName} role={session.role} organizationName={session.organizationName}>
      <div className="form-page">
        <p className="dashboard-date">Meetings</p>
        <h1>Create a meeting</h1>
        <p>Schedule an authorized internal meeting for {session.organizationName}.</p>
        <CreateMeetingForm commitments={commitments}/>
      </div>
    </AppShell>
  );
}
