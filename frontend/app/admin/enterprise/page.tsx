import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { EnterpriseAdmin } from "@/components/enterprise-admin";
import { getSession } from "@/lib/session";

export default async function EnterprisePage() {
  const session = await getSession();
  if (!session) redirect("/");
  if (!["owner", "admin"].includes(session.role)) redirect("/home");
  return <AppShell displayName={session.displayName} role={session.role} organizationName={session.organizationName}><EnterpriseAdmin organizationName={session.organizationName} /></AppShell>;
}
