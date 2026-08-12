import { redirect } from "next/navigation";
import { AddMemberForm } from "@/components/add-member-form";
import { AppShell } from "@/components/app-shell";
import { getDatabase } from "@/lib/db";
import { getSession } from "@/lib/session";
import { canAdministerOrganization, canViewPrivateDirectory } from "@/lib/access-control";

export default async function PeoplePage() {
  const session = await getSession();
  if (!session) redirect("/");
  const sql = getDatabase();
  const privateDirectory = canViewPrivateDirectory(session.role);
  const members = await sql<{ id: string; name: string; email: string | null; role: string | null }[]>`
    SELECT u.id, u.name,
      CASE WHEN ${privateDirectory} THEN u.email ELSE NULL END AS email,
      CASE WHEN ${privateDirectory} THEN om.role::text ELSE NULL END AS role
    FROM organization_memberships om JOIN users u ON u.id = om.user_id
    WHERE om.organization_id = ${session.organizationId}
    ORDER BY u.name
  `;

  return (
    <AppShell displayName={session.displayName} role={session.role} organizationName={session.organizationName}>
      <div className="form-page people-page">
        <p className="dashboard-date">{session.organizationName}</p>
        <h1>People</h1>
        <p>Members who can be invited to internal meetings.</p>
        {canAdministerOrganization(session.role) ? <AddMemberForm /> : null}
        <div className="people-list">
          {members.map((member) => (
            <article key={member.id}>
              <span>{member.name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2)}</span>
              <div><strong>{member.name}</strong><small>{member.email ?? "Organization member"}</small></div>
              {member.role ? <b>{member.role}</b> : null}
            </article>
          ))}
        </div>
      </div>
    </AppShell>
  );
}
