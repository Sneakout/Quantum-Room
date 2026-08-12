import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { HierarchyAdmin } from "@/components/hierarchy-admin";
import { getSession } from "@/lib/session";

export default async function HierarchyPage() {
  const session = await getSession();
  if (!session) redirect("/");
  if (!["owner", "admin"].includes(session.role)) redirect("/home");
  return (
    <AppShell displayName={session.displayName} role={session.role} organizationName={session.organizationName}>
      <HierarchyAdmin organizationName={session.organizationName} />
    </AppShell>
  );
}
