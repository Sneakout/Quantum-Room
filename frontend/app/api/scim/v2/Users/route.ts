import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { getDatabase } from "@/lib/db";
import { authenticateScim, scim, scimError } from "@/lib/scim";

const USER_SCHEMA = "urn:ietf:params:scim:schemas:core:2.0:User";
const ENTERPRISE_SCHEMA =
  "urn:ietf:params:scim:schemas:extension:enterprise:2.0:User";

function resource(
  row: {
    id: string;
    email: string;
    name: string;
    active: boolean;
    employeeNumber?: string | null;
    costCenter?: string | null;
    department?: string | null;
    employmentType?: string | null;
    managerId?: string | null;
  },
  base: string,
) {
  return {
    schemas: [USER_SCHEMA, ENTERPRISE_SCHEMA],
    id: row.id,
    userName: row.email,
    displayName: row.name,
    active: row.active,
    emails: [{ value: row.email, primary: true }],
    [ENTERPRISE_SCHEMA]: {
      employeeNumber: row.employeeNumber ?? undefined,
      costCenter: row.costCenter ?? undefined,
      department: row.department ?? undefined,
      organization: row.employmentType ?? undefined,
      manager: row.managerId ? { value: row.managerId } : undefined,
    },
    meta: { resourceType: "User", location: `${base}/${row.id}` },
  };
}

export async function GET(request: Request) {
  const auth = await authenticateScim(request);
  if (!auth) return scimError("Invalid bearer token.", 401);
  const sql = getDatabase();
  const url = new URL(request.url);
  const match = url.searchParams
    .get("filter")
    ?.match(/^userName eq "([^"]+)"$/i);
  const rows = match
    ? await sql<
        Array<{ id: string; email: string; name: string; active: boolean }>
      >`SELECT u.id,u.email,u.name,om.active,p.employee_number AS "employeeNumber",p.cost_center AS "costCenter",p.attributes->>'department' AS department,p.employment_type AS "employmentType",r.manager_user_id AS "managerId" FROM organization_memberships om JOIN users u ON u.id=om.user_id LEFT JOIN organization_employee_profiles p ON p.organization_id=om.organization_id AND p.user_id=u.id AND p.effective_until IS NULL LEFT JOIN organization_reporting_relationships r ON r.organization_id=om.organization_id AND r.report_user_id=u.id AND r.relationship_type='manager' AND r.effective_until IS NULL WHERE om.organization_id=${auth.organizationId} AND lower(u.email)=lower(${match[1]})`
    : await sql<
        Array<{ id: string; email: string; name: string; active: boolean }>
      >`SELECT u.id,u.email,u.name,om.active,p.employee_number AS "employeeNumber",p.cost_center AS "costCenter",p.attributes->>'department' AS department,p.employment_type AS "employmentType",r.manager_user_id AS "managerId" FROM organization_memberships om JOIN users u ON u.id=om.user_id LEFT JOIN organization_employee_profiles p ON p.organization_id=om.organization_id AND p.user_id=u.id AND p.effective_until IS NULL LEFT JOIN organization_reporting_relationships r ON r.organization_id=om.organization_id AND r.report_user_id=u.id AND r.relationship_type='manager' AND r.effective_until IS NULL WHERE om.organization_id=${auth.organizationId} ORDER BY u.name`;
  const base = `${url.origin}${url.pathname}`;
  return scim({
    schemas: ["urn:ietf:params:scim:api:messages:2.0:ListResponse"],
    totalResults: rows.length,
    startIndex: 1,
    itemsPerPage: rows.length,
    Resources: rows.map((row) => resource(row, base)),
  });
}

export async function POST(request: Request) {
  const auth = await authenticateScim(request);
  if (!auth) return scimError("Invalid bearer token.", 401);
  const body = (await request.json()) as {
    externalId?: string;
    userName?: string;
    displayName?: string;
    active?: boolean;
    name?: { formatted?: string };
    [ENTERPRISE_SCHEMA]?: {
      employeeNumber?: string;
      costCenter?: string;
      organization?: string;
      division?: string;
      department?: string;
      manager?: { value?: string; displayName?: string };
    };
  };
  const email = body.userName?.trim().toLowerCase();
  if (!email || !email.includes("@"))
    return scimError("userName must be a work email.");
  const name =
    body.displayName?.trim() ||
    body.name?.formatted?.trim() ||
    email.split("@")[0];
  const sql = getDatabase();
  const passwordHash = await bcrypt.hash(randomBytes(32).toString("hex"), 12);
  const [user] = await sql<
    Array<{ id: string; email: string; name: string }>
  >`INSERT INTO users(email,name,password_hash) VALUES(${email},${name},${passwordHash}) ON CONFLICT(email) DO UPDATE SET name=EXCLUDED.name RETURNING id,email,name`;
  await sql`INSERT INTO organization_memberships(organization_id,user_id,role,active) VALUES(${auth.organizationId},${user.id},'participant',${body.active !== false}) ON CONFLICT(organization_id,user_id) DO UPDATE SET active=EXCLUDED.active`;
  if(body.externalId)await sql`INSERT INTO organization_person_references(organization_id,user_id,source_id,external_id,external_principal,raw_data) VALUES(${auth.organizationId},${user.id},${auth.sourceId},${body.externalId},${email},${sql.json(JSON.parse(JSON.stringify(body)))}) ON CONFLICT(source_id,external_id) DO UPDATE SET user_id=excluded.user_id,external_principal=excluded.external_principal,raw_data=excluded.raw_data,last_seen_at=now()`;
  const enterprise = body[ENTERPRISE_SCHEMA];
  if (enterprise) {
    await sql`UPDATE organization_employee_profiles SET effective_until=now() WHERE organization_id=${auth.organizationId} AND user_id=${user.id} AND effective_until IS NULL`;
    await sql`INSERT INTO organization_employee_profiles(organization_id,user_id,employee_number,employment_type,employment_status,cost_center,attributes,source_id) VALUES(${auth.organizationId},${user.id},${enterprise.employeeNumber ?? null},${enterprise.organization ?? null},${body.active === false ? "inactive" : "active"},${enterprise.costCenter ?? null},${sql.json({ division: enterprise.division ?? null, department: enterprise.department ?? null })},${auth.sourceId})`;
    if (enterprise.manager?.value) {
      const [manager] = await sql`
        SELECT user_id FROM organization_person_references
        WHERE organization_id=${auth.organizationId} AND source_id=${auth.sourceId} AND external_id=${enterprise.manager.value}
        UNION
        SELECT user_id FROM organization_memberships
        WHERE organization_id=${auth.organizationId} AND user_id::text=${enterprise.manager.value}
        LIMIT 1`;
      if (manager && manager.user_id !== user.id) {
        await sql`UPDATE organization_reporting_relationships SET effective_until=now() WHERE organization_id=${auth.organizationId} AND report_user_id=${user.id} AND relationship_type='manager' AND effective_until IS NULL`;
        await sql`INSERT INTO organization_reporting_relationships(organization_id,manager_user_id,report_user_id,relationship_type,source_id,external_id) VALUES(${auth.organizationId},${manager.user_id},${user.id},'manager',${auth.sourceId},${enterprise.manager.value}) ON CONFLICT(organization_id,report_user_id,relationship_type) WHERE effective_until IS NULL DO NOTHING`;
      }
    }
  }
  return scim(
    resource(
      { ...user, active: body.active !== false },
      `${new URL(request.url).origin}${new URL(request.url).pathname}`,
    ),
    201,
  );
}
