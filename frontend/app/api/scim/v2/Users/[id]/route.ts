import { getDatabase } from "@/lib/db";
import { authenticateScim, scim, scimError } from "@/lib/scim";

const USER_SCHEMA = "urn:ietf:params:scim:schemas:core:2.0:User";
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const auth = await authenticateScim(request); if (!auth) return scimError("Invalid bearer token.", 401);
  const { id } = await context.params; const sql = getDatabase();
  const [u] = await sql<Array<{ id:string;email:string;name:string;active:boolean }>>`SELECT u.id,u.email,u.name,om.active FROM organization_memberships om JOIN users u ON u.id=om.user_id WHERE om.organization_id=${auth.organizationId} AND u.id=${id}`;
  if (!u) return scimError("User not found.", 404);
  return scim({ schemas:[USER_SCHEMA], id:u.id,userName:u.email,displayName:u.name,active:u.active });
}
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const auth = await authenticateScim(request); if (!auth) return scimError("Invalid bearer token.", 401);
  const { id } = await context.params; const body=await request.json() as { active?:boolean;displayName?:string;Operations?:Array<{path?:string;value?:unknown}> };
  let active=body.active,displayName=body.displayName;
  for(const op of body.Operations??[]){if(op.path?.toLowerCase()==="active")active=Boolean(op.value);if(op.path?.toLowerCase()==="displayname")displayName=String(op.value)}
  const sql=getDatabase();
  const [member]=await sql`SELECT 1 FROM organization_memberships WHERE organization_id=${auth.organizationId} AND user_id=${id}`;
  if(!member)return scimError("User not found.",404);
  if(displayName)await sql`UPDATE users SET name=${displayName} WHERE id=${id} AND (SELECT count(*) FROM organization_memberships WHERE user_id=${id})=1 AND EXISTS(SELECT 1 FROM organization_memberships WHERE organization_id=${auth.organizationId} AND user_id=${id})`;
  if(active!==undefined)await sql`UPDATE organization_memberships SET active=${active} WHERE organization_id=${auth.organizationId} AND user_id=${id}`;
  return GET(request,context);
}
export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const auth=await authenticateScim(request);if(!auth)return scimError("Invalid bearer token.",401);const {id}=await context.params;const sql=getDatabase();
  await sql`UPDATE organization_memberships SET active=false WHERE organization_id=${auth.organizationId} AND user_id=${id}`;return new Response(null,{status:204});
}
