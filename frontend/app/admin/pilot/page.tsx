import {redirect} from "next/navigation";
import {AppShell} from "@/components/app-shell";
import {PilotControl} from "@/components/pilot-control";
import {getSession} from "@/lib/session";
export default async function PilotPage(){const s=await getSession();if(!s)redirect("/signin");if(!["owner","admin"].includes(s.role))redirect("/home");return <AppShell displayName={s.displayName} role={s.role} organizationName={s.organizationName}><PilotControl organizationName={s.organizationName}/></AppShell>}
