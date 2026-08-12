import { redirect } from "next/navigation";
import { AgentApprovalInbox } from "@/components/agent-approval-inbox";
import { AppShell } from "@/components/app-shell";
import { getSession } from "@/lib/session";
export default async function Page() {
  const s = await getSession();
  if (!s) redirect("/");
  if (!["owner", "admin"].includes(s.role)) redirect("/home");
  return <AppShell displayName={s.displayName} role={s.role} organizationName={s.organizationName}><AgentApprovalInbox /></AppShell>;
}
