import {redirect} from "next/navigation";
import {AppShell} from "@/components/app-shell";
import {PilotFeedback} from "@/components/pilot-feedback";
import {getDatabase} from "@/lib/db";
import {getSession} from "@/lib/session";
export default async function PilotFeedbackPage(){const s=await getSession();if(!s)redirect("/signin");const sql=getDatabase();const meetings=await sql<Array<{id:string;title:string;date:string}>>`SELECT DISTINCT m.id,m.title,m.scheduled_start::text AS date FROM meetings m LEFT JOIN meeting_participants p ON p.meeting_id=m.id WHERE m.organization_id=${s.organizationId} AND (m.host_id=${s.userId} OR p.user_id=${s.userId}) ORDER BY m.scheduled_start DESC LIMIT 30`;return <AppShell displayName={s.displayName} role={s.role} organizationName={s.organizationName}><PilotFeedback meetings={meetings}/></AppShell>}
