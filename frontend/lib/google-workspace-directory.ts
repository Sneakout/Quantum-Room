import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { hash } from "bcryptjs";
import { JWT } from "google-auth-library";
import { getDatabase } from "@/lib/db";
import {
  enforceFieldSourcePriority,
  mappedDirectoryValues,
  recordDirectoryFieldProvenance,
} from "@/lib/directory-mapping";
import {
  GoogleGroup,
  GoogleMember,
  GoogleOrgUnit,
  GoogleUser,
  customSchemaValues,
  primaryOrganization,
} from "@/lib/google-workspace-api";
export const GOOGLE_DIRECTORY_SCOPES = [
  "https://www.googleapis.com/auth/admin.directory.user.readonly",
  "https://www.googleapis.com/auth/admin.directory.orgunit.readonly",
  "https://www.googleapis.com/auth/admin.directory.group.readonly",
  "https://www.googleapis.com/auth/admin.directory.group.member.readonly",
];
type Connection = {
  id: string;
  organizationId: string;
  sourceId: string;
  customerId: string;
  primaryDomain: string;
  delegatedAdminEmail: string;
  customSchemaNames: string[];
  syncOrgUnits: boolean;
  syncGroups: boolean;
};
const sha = (v: unknown) =>
    createHash("sha256").update(JSON.stringify(v)).digest("hex"),
  plain = (v: unknown) => JSON.parse(JSON.stringify(v));
async function token(c: Connection) {
  const email = process.env.GOOGLE_WORKSPACE_SERVICE_ACCOUNT_EMAIL,
    key = process.env.GOOGLE_WORKSPACE_PRIVATE_KEY?.replace(/\\n/g, "\n");
  if (!email || !key)
    throw new Error(
      "Google Workspace service-account credentials are not configured.",
    );
  const client = new JWT({
    email,
    key,
    subject: c.delegatedAdminEmail,
    scopes: GOOGLE_DIRECTORY_SCOPES,
  });
  const result = await client.getAccessToken();
  if (!result.token) throw new Error("Google did not return an access token.");
  return result.token;
}
async function call<T>(path: string, accessToken: string) {
  const response = await fetch(
    `https://admin.googleapis.com/admin/directory/v1${path}`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );
  if (!response.ok)
    throw new Error(
      `Google Directory request failed (${response.status}). ${(await response.text()).slice(0, 300)}`,
    );
  return response.json() as Promise<T>;
}
async function pages<T>(path: string, key: string, accessToken: string) {
  const all: T[] = [];
  let pageToken = "";
  do {
    const separator = path.includes("?") ? "&" : "?";
    const body = await call<Record<string, unknown>>(
      path +
        (pageToken
          ? `${separator}pageToken=${encodeURIComponent(pageToken)}`
          : ""),
      accessToken,
    );
    all.push(...((body[key] as T[] | undefined) ?? []));
    pageToken = String(body.nextPageToken ?? "");
  } while (pageToken);
  return all;
}
async function connection(id: string, organizationId: string) {
  const sql = getDatabase();
  const [row] = await sql<
    Array<Connection>
  >`SELECT id,organization_id AS "organizationId",source_id AS "sourceId",customer_id AS "customerId",primary_domain AS "primaryDomain",delegated_admin_email AS "delegatedAdminEmail",custom_schema_names AS "customSchemaNames",sync_org_units AS "syncOrgUnits",sync_groups AS "syncGroups" FROM google_workspace_connections WHERE id=${id} AND organization_id=${organizationId} AND status NOT IN ('paused','disconnected')`;
  if (!row) throw new Error("Google Workspace connection was not found.");
  return row;
}
async function stage(
  c: Connection,
  type: "user" | "org_unit" | "group",
  id: string,
  name: string,
  payload: unknown,
  seen: Date,
) {
  const sql = getDatabase();
  await sql`INSERT INTO google_workspace_objects(connection_id,organization_id,object_type,external_id,display_name,payload,payload_hash,last_seen_at,deleted_at) VALUES(${c.id},${c.organizationId},${type},${id},${name},${sql.json(plain(payload))},${sha(payload)},${seen},NULL) ON CONFLICT(connection_id,object_type,external_id) DO UPDATE SET display_name=excluded.display_name,payload=excluded.payload,payload_hash=excluded.payload_hash,last_seen_at=excluded.last_seen_at,deleted_at=NULL`;
}
async function person(c: Connection, u: GoogleUser, at: Date) {
  const sql = getDatabase(),
    mapping = await mappedDirectoryValues(c.sourceId, "user", u),
    email = String(
      mapping.mapped["identity.email"] || u.primaryEmail,
    ).toLowerCase();
  const [ref] = await sql<
    Array<{ userId: string }>
  >`SELECT user_id AS "userId" FROM organization_person_references WHERE source_id=${c.sourceId} AND external_id=${u.id}`;
  let userId = ref?.userId;
  if (!userId) {
    const [existing] = await sql<
      Array<{ id: string }>
    >`SELECT id FROM users WHERE email=${email}`;
    userId = existing?.id;
  }
  if (!userId) {
    const [made] = await sql<
      Array<{ id: string }>
    >`INSERT INTO users(name,email,password_hash) VALUES(${String(u.name?.fullName || email).slice(0, 80)},${email},${await hash(randomUUID(), 10)}) RETURNING id`;
    userId = made.id;
  }
  mapping.mapped=await enforceFieldSourcePriority({organizationId:c.organizationId,entityType:"person",entityId:userId,sourceId:c.sourceId,values:mapping.mapped});
  const org = primaryOrganization(u),
    attrs = {
      orgUnitPath: u.orgUnitPath ?? "/",
      department: org.department ?? null,
      customSchemas: customSchemaValues(u, c.customSchemaNames),
    };
  await sql.begin(async (tx) => {
    await tx`UPDATE users SET name=${String(mapping.mapped["identity.name"] || u.name?.fullName || email).slice(0, 80)},updated_at=now() WHERE id=${userId}`;
    await tx`INSERT INTO organization_memberships(organization_id,user_id,role,active) VALUES(${c.organizationId},${userId},'participant',${!u.suspended}) ON CONFLICT(organization_id,user_id) DO UPDATE SET active=excluded.active`;
    await tx`INSERT INTO organization_person_references(organization_id,user_id,source_id,external_id,external_principal,raw_data) VALUES(${c.organizationId},${userId},${c.sourceId},${u.id},${email},${tx.json(plain(u))}) ON CONFLICT(source_id,external_id) DO UPDATE SET user_id=excluded.user_id,external_principal=excluded.external_principal,raw_data=excluded.raw_data,last_seen_at=now()`;
    const profile = {
      jobTitle:
        String(mapping.mapped["profile.jobTitle"] ?? org.title ?? "") || null,
      employmentStatus: u.suspended ? "suspended" : "active",
      location:
        String(mapping.mapped["profile.location"] ?? org.location ?? "") ||
        null,
      costCenter:
        String(mapping.mapped["profile.costCenter"] ?? org.costCenter ?? "") ||
        null,
      attributes: {
        ...attrs,
        mapped: mapping.mapped,
        mappingErrors: mapping.errors,
      },
    };
    const [current] = await tx<
      Array<typeof profile>
    >`SELECT job_title AS "jobTitle",employment_status AS "employmentStatus",location,cost_center AS "costCenter",attributes FROM organization_employee_profiles WHERE organization_id=${c.organizationId} AND user_id=${userId} AND effective_until IS NULL`;
    if (!current || sha(current) !== sha(profile)) {
      await tx`UPDATE organization_employee_profiles SET effective_until=${at} WHERE organization_id=${c.organizationId} AND user_id=${userId} AND effective_until IS NULL AND effective_from<${at}`;
      await tx`INSERT INTO organization_employee_profiles(organization_id,user_id,job_title,employment_status,location,cost_center,attributes,effective_from,source_id) VALUES(${c.organizationId},${userId},${profile.jobTitle},${profile.employmentStatus},${profile.location},${profile.costCenter},${tx.json(plain(profile.attributes))},${at},${c.sourceId})`;
    }
  });
  await recordDirectoryFieldProvenance({
    organizationId: c.organizationId,
    entityType: "person",
    entityId: userId,
    sourceId: c.sourceId,
    externalObjectId: u.id,
    values: mapping.mapped,
    effectiveAt: at,
  });
  return userId;
}
async function unit(
  c: Connection,
  type: "org_unit" | "group",
  externalId: string,
  name: string,
  description: string,
  parentExternalId: string | null,
  payload: unknown,
  at: Date,
) {
  const sql = getDatabase(),
    kindKey = type === "org_unit" ? "organizational_unit" : "google_group",
    externalType = type === "org_unit" ? "google_org_unit" : "google_group";
  const [kind] = await sql<
    Array<{ id: string }>
  >`SELECT id FROM organization_unit_kinds WHERE organization_id=${c.organizationId} AND key=${kindKey}`;
  const [existing] = await sql<
    Array<{ unitId: string }>
  >`SELECT unit_id AS "unitId" FROM organization_unit_references WHERE source_id=${c.sourceId} AND external_type=${externalType} AND external_id=${externalId}`;
  let unitId = existing?.unitId;
  let parentId: null | string = null;
  if (parentExternalId) {
    const [parent] = await sql<
      Array<{ unitId: string }>
    >`SELECT unit_id AS "unitId" FROM organization_unit_references WHERE source_id=${c.sourceId} AND external_type='google_org_unit' AND external_id=${parentExternalId}`;
    parentId = parent?.unitId ?? null;
  }
  if (!unitId) {
    const [made] = await sql<
      Array<{ id: string }>
    >`INSERT INTO organization_units(organization_id,kind_id,parent_unit_id,name,description,source_id,effective_from) VALUES(${c.organizationId},${kind.id},${parentId},${name.slice(0, 160)},${description},${c.sourceId},${at}) RETURNING id`;
    unitId = made.id;
    await sql`INSERT INTO organization_unit_references(unit_id,source_id,external_type,external_id,raw_data) VALUES(${unitId},${c.sourceId},${externalType},${externalId},${sql.json(plain(payload))})`;
    await sql`INSERT INTO organization_unit_versions(unit_id,organization_id,kind_id,parent_unit_id,name,description,status,effective_from,source_id,change_reason,snapshot) VALUES(${unitId},${c.organizationId},${kind.id},${parentId},${name.slice(0, 160)},${description},'active',${at},${c.sourceId},'Imported from Google Workspace',${sql.json(plain(payload))})`;
  } else {
    const [old] = await sql<
      Array<{ name: string; description: string; parentId: string | null }>
    >`SELECT name,description,parent_unit_id AS "parentId" FROM organization_units WHERE id=${unitId}`;
    if (
      old &&
      (old.name !== name ||
        old.description !== description ||
        old.parentId !== parentId)
    ) {
      await sql.begin(async (tx) => {
        await tx`UPDATE organization_unit_versions SET effective_until=${at} WHERE unit_id=${unitId} AND effective_until IS NULL AND effective_from<${at}`;
        await tx`UPDATE organization_units SET name=${name.slice(0, 160)},description=${description},parent_unit_id=${parentId},status='active',effective_until=NULL,updated_at=now() WHERE id=${unitId}`;
        await tx`INSERT INTO organization_unit_versions(unit_id,organization_id,kind_id,parent_unit_id,name,description,status,effective_from,source_id,change_reason,snapshot) VALUES(${unitId},${c.organizationId},${kind.id},${parentId},${name.slice(0, 160)},${description},'active',${at},${c.sourceId},'Reconciled from Google Workspace',${tx.json(plain(payload))})`;
      });
    }
  }
  return unitId;
}
export async function runGoogleWorkspaceSync(
  connectionId: string,
  organizationId: string,
  requestedBy: string,
  mode: "preview" | "reconcile",
) {
  const sql = getDatabase(),
    c = await connection(connectionId, organizationId),
    at = new Date();
  const [run] = await sql<
    Array<{ id: string }>
  >`INSERT INTO google_workspace_sync_runs(connection_id,organization_id,requested_by,mode) VALUES(${c.id},${organizationId},${requestedBy},${mode}) RETURNING id`;
  await sql`UPDATE google_workspace_connections SET status='syncing',last_error=NULL WHERE id=${c.id}`;
  const counters = {
    users: 0,
    orgUnits: 0,
    groups: 0,
    memberships: 0,
    nestedGroups: 0,
    deleted: 0,
  };
  try {
    const access = await token(c);
    const users = await pages<GoogleUser>(
      `/users?customer=${encodeURIComponent(c.customerId)}&maxResults=500&orderBy=email&projection=full`,
      "users",
      access,
    );
    let orgUnits: GoogleOrgUnit[] = [];
    if (c.syncOrgUnits) {
      const body = await call<{ organizationUnits?: GoogleOrgUnit[] }>(
        `/customer/${encodeURIComponent(c.customerId)}/orgunits?type=all`,
        access,
      );
      orgUnits = body.organizationUnits ?? [];
    }
    const groups = c.syncGroups
      ? await pages<GoogleGroup>(
          `/groups?customer=${encodeURIComponent(c.customerId)}&maxResults=200`,
          "groups",
          access,
        )
      : [];
    if (mode === "reconcile") {
      const [baseline] = await sql<
          Array<{ count: number }>
        >`SELECT count(*)::int AS count FROM google_workspace_objects WHERE connection_id=${c.id} AND object_type='user' AND deleted_at IS NULL`,
        missing = Math.max(0, (baseline?.count ?? 0) - users.length),
        [protection] = await sql<
          Array<{ maxPercent: number; maxCount: number }>
        >`SELECT max_deactivation_percent::float AS "maxPercent",max_deactivation_count AS "maxCount" FROM organization_data_protection_policies WHERE organization_id=${organizationId}`,
        percent = baseline?.count ? (missing / baseline.count) * 100 : 0;
      if (
        missing > (protection?.maxCount ?? 25) ||
        percent > (protection?.maxPercent ?? 10)
      ) {
        await sql`INSERT INTO directory_sync_audit_events(organization_id,source_id,actor_user_id,run_id,event_type,severity,counts) VALUES(${organizationId},${c.sourceId},${requestedBy},${run.id},'google.mass_deactivation_blocked','critical',${sql.json({ missing, percent })})`;
        throw new Error(
          `Safety stop: Google reconciliation would deactivate ${missing} people (${percent.toFixed(1)}%).`,
        );
      }
    }
    for (const ou of orgUnits.sort(
      (a, b) =>
        a.orgUnitPath.split("/").length - b.orgUnitPath.split("/").length,
    )) {
      await stage(c, "org_unit", ou.orgUnitId, ou.name, ou, at);
      counters.orgUnits++;
      if (mode === "reconcile")
        await unit(
          c,
          "org_unit",
          ou.orgUnitId,
          ou.name,
          ou.description ?? "",
          ou.parentOrgUnitId ?? null,
          ou,
          at,
        );
    }
    for (const u of users) {
      await stage(c, "user", u.id, u.name?.fullName ?? u.primaryEmail, u, at);
      counters.users++;
      if (mode === "reconcile") {
        const userId = await person(c, u, at);
        if (u.orgUnitPath) {
          const target = orgUnits.find((x) => x.orgUnitPath === u.orgUnitPath);
          if (target) {
            const [ref] = await sql<
              Array<{ unitId: string }>
            >`SELECT unit_id AS "unitId" FROM organization_unit_references WHERE source_id=${c.sourceId} AND external_type='google_org_unit' AND external_id=${target.orgUnitId}`;
            if (ref)
              await sql`INSERT INTO organization_unit_memberships(organization_id,unit_id,user_id,membership_role,is_primary,effective_from,source_id,external_id) VALUES(${c.organizationId},${ref.unitId},${userId},'member',true,${at},${c.sourceId},${target.orgUnitId}) ON CONFLICT(unit_id,user_id,membership_role) WHERE effective_until IS NULL DO NOTHING`;
          }
        }
      }
    }
    for (const g of groups) {
      await stage(c, "group", g.id, g.name ?? g.email, g, at);
      counters.groups++;
      if (mode === "reconcile")
        await unit(
          c,
          "group",
          g.id,
          g.name ?? g.email,
          g.description ?? "",
          null,
          g,
          at,
        );
    }
    if (c.syncGroups) {
      for (const g of groups) {
        const members = await pages<GoogleMember>(
          `/groups/${encodeURIComponent(g.id)}/members?maxResults=200&includeDerivedMembership=false`,
          "members",
          access,
        );
        for (const m of members) {
          counters.memberships++;
          if (m.type === "GROUP") counters.nestedGroups++;
          await sql`INSERT INTO google_workspace_group_memberships(connection_id,parent_group_id,member_external_id,member_type,role,last_seen_at,removed_at) VALUES(${c.id},${g.id},${m.id},${m.type},${m.role ?? "MEMBER"},${at},NULL) ON CONFLICT(connection_id,parent_group_id,member_external_id) DO UPDATE SET member_type=excluded.member_type,role=excluded.role,last_seen_at=excluded.last_seen_at,removed_at=NULL`;
          if (mode !== "reconcile") continue;
          const [parent] = await sql<
            Array<{ unitId: string }>
          >`SELECT unit_id AS "unitId" FROM organization_unit_references WHERE source_id=${c.sourceId} AND external_type='google_group' AND external_id=${g.id}`;
          if (m.type === "USER") {
            const [p] = await sql<
              Array<{ userId: string }>
            >`SELECT user_id AS "userId" FROM organization_person_references WHERE source_id=${c.sourceId} AND external_id=${m.id}`;
            if (parent && p)
              await sql`INSERT INTO organization_unit_memberships(organization_id,unit_id,user_id,membership_role,effective_from,source_id,external_id) VALUES(${c.organizationId},${parent.unitId},${p.userId},${(m.role ?? "MEMBER").toLowerCase()},${at},${c.sourceId},${g.id}) ON CONFLICT(unit_id,user_id,membership_role) WHERE effective_until IS NULL DO NOTHING`;
          } else if (m.type === "GROUP") {
            const [child] = await sql<
              Array<{ unitId: string }>
            >`SELECT unit_id AS "unitId" FROM organization_unit_references WHERE source_id=${c.sourceId} AND external_type='google_group' AND external_id=${m.id}`;
            if (parent && child)
              await sql`INSERT INTO google_workspace_group_edges(connection_id,parent_unit_id,child_unit_id,effective_from) SELECT ${c.id},${parent.unitId},${child.unitId},${at} WHERE ${parent.unitId}<>${child.unitId} AND NOT EXISTS(SELECT 1 FROM google_workspace_group_edges WHERE connection_id=${c.id} AND parent_unit_id=${parent.unitId} AND child_unit_id=${child.unitId} AND effective_until IS NULL)`;
          }
        }
      }
    }
    if (mode === "reconcile") {
      const stale =
        await sql`UPDATE google_workspace_objects SET deleted_at=${at} WHERE connection_id=${c.id} AND deleted_at IS NULL AND last_seen_at<${at} RETURNING object_type,external_id`;
      counters.deleted = stale.length;
      await sql`UPDATE organization_memberships om SET active=false FROM organization_person_references pr,google_workspace_objects go WHERE pr.user_id=om.user_id AND pr.source_id=${c.sourceId} AND go.connection_id=${c.id} AND go.object_type='user' AND go.external_id=pr.external_id AND go.deleted_at IS NOT NULL AND om.organization_id=${c.organizationId}`;
      await sql`UPDATE organization_units ou SET status='archived',effective_until=${at},updated_at=now() FROM organization_unit_references ur,google_workspace_objects go WHERE ur.unit_id=ou.id AND ur.source_id=${c.sourceId} AND go.connection_id=${c.id} AND go.external_id=ur.external_id AND go.deleted_at IS NOT NULL AND ((go.object_type='group' AND ur.external_type='google_group') OR (go.object_type='org_unit' AND ur.external_type='google_org_unit'))`;
      await sql`UPDATE google_workspace_group_memberships SET removed_at=${at} WHERE connection_id=${c.id} AND removed_at IS NULL AND last_seen_at<${at}`;
      await sql`UPDATE google_workspace_group_edges e SET effective_until=${at} WHERE connection_id=${c.id} AND effective_until IS NULL AND effective_from<${at} AND NOT EXISTS(SELECT 1 FROM google_workspace_group_memberships gm JOIN organization_unit_references p ON p.external_id=gm.parent_group_id AND p.external_type='google_group' JOIN organization_unit_references ch ON ch.external_id=gm.member_external_id AND ch.external_type='google_group' WHERE gm.connection_id=${c.id} AND gm.removed_at IS NULL AND p.unit_id=e.parent_unit_id AND ch.unit_id=e.child_unit_id)`;
    }
    await sql`UPDATE google_workspace_sync_runs SET status='completed',counters=${sql.json(counters)},completed_at=now() WHERE id=${run.id}`;
    await sql`UPDATE google_workspace_connections SET status='connected',last_reconciled_at=CASE WHEN ${mode}='reconcile' THEN now() ELSE last_reconciled_at END,last_error=NULL,updated_at=now() WHERE id=${c.id}`;
    await sql`UPDATE organization_directory_sources SET status='active',last_synced_at=now(),updated_at=now() WHERE id=${c.sourceId}`;
    await sql`INSERT INTO directory_sync_audit_events(organization_id,source_id,actor_user_id,run_id,event_type,counts) VALUES(${organizationId},${c.sourceId},${requestedBy},${run.id},'google.reconcile.completed',${sql.json(counters)})`;
    return { runId: run.id, counters };
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Google Workspace synchronization failed.";
    await sql`UPDATE google_workspace_sync_runs SET status='failed',error=${message},completed_at=now() WHERE id=${run.id}`;
    await sql`UPDATE google_workspace_connections SET status='error',last_error=${message},updated_at=now() WHERE id=${c.id}`;
    throw error;
  }
}
export async function createGoogleWorkspaceConnection(
  organizationId: string,
  userId: string,
  input: {
    primaryDomain: string;
    delegatedAdminEmail: string;
    customerId: string;
    customSchemaNames: string[];
  },
) {
  const sql = getDatabase();
  return sql.begin(async (tx) => {
    const [source] = await tx<
      Array<{ id: string }>
    >`INSERT INTO organization_directory_sources(organization_id,source_type,display_name,external_tenant_id,authoritative_fields) VALUES(${organizationId},'google_workspace',${`Google Workspace · ${input.primaryDomain}`},${input.customerId},ARRAY['identity','employment','org_units','groups']) ON CONFLICT(organization_id,source_type,display_name) DO UPDATE SET status='active',updated_at=now() RETURNING id`;
    const [c] = await tx<
      Array<{ id: string }>
    >`INSERT INTO google_workspace_connections(organization_id,source_id,customer_id,primary_domain,delegated_admin_email,custom_schema_names,created_by) VALUES(${organizationId},${source.id},${input.customerId},${input.primaryDomain},${input.delegatedAdminEmail},${input.customSchemaNames},${userId}) ON CONFLICT(organization_id,primary_domain) DO UPDATE SET delegated_admin_email=excluded.delegated_admin_email,customer_id=excluded.customer_id,custom_schema_names=excluded.custom_schema_names,status='connected',updated_at=now() RETURNING id`;
    return c.id;
  });
}
