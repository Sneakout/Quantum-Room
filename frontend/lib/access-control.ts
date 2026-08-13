export type OrganizationRole = "owner" | "admin" | "department_admin" | "host" | "participant";
export type NavigationKey = "today" | "meetings" | "actions" | "memory" | "assistant" | "feedback" | "insights" | "enterprise" | "pilot" | "hierarchy" | "agents" | "approvals" | "agent_activity" | "people";
const core: NavigationKey[] = ["today","meetings","actions","memory","assistant","feedback","people"];
export function navigationForRole(role:OrganizationRole):NavigationKey[]{
  if(role==="owner"||role==="admin")return ["today","meetings","actions","memory","assistant","feedback","insights","enterprise","pilot","hierarchy","agents","approvals","agent_activity","people"];
  if(role==="department_admin"||role==="host")return ["today","meetings","actions","memory","assistant","feedback","insights","people"];
  return core;
}
export const canViewInsights=(role:OrganizationRole)=>role!=="participant";
export const canViewPrivateDirectory=(role:OrganizationRole)=>role==="owner"||role==="admin";
export const canAdministerOrganization=(role:OrganizationRole)=>role==="owner"||role==="admin";
