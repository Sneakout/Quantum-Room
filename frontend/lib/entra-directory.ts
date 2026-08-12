import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { hash } from "bcryptjs";
import { getDatabase } from "@/lib/db";
import {
  enforceFieldSourcePriority,
  mappedDirectoryValues,
  recordDirectoryFieldProvenance,
} from "@/lib/directory-mapping";
import {
  DEFAULT_USER_FIELDS,
  EntraGroup,
  EntraUser,
  classifyEntraGroup,
  extractEntraExtensions,
  getEntraAppToken,
  graphCollection,
} from "@/lib/entra-graph";

type Connection = {
  id: string;
  organizationId: string;
  sourceId: string;
  tenantId: string;
  extensionFields: string[];
  syncManagers: boolean;
  syncGroups: boolean;
};
type SyncMode = "full" | "delta" | "reconcile" | "preview";
const digest = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
const json = (value: unknown) => JSON.parse(JSON.stringify(value));

async function connectionFor(id: string, organizationId?: string) {
  const sql = getDatabase();
  const [row] = await sql<Array<Connection>>`
    SELECT id,organization_id AS "organizationId",source_id AS "sourceId",tenant_id AS "tenantId",
      extension_fields AS "extensionFields",sync_managers AS "syncManagers",sync_groups AS "syncGroups"
    FROM entra_directory_connections WHERE id=${id} AND (${organizationId ?? null}::uuid IS NULL OR organization_id=${organizationId ?? null})
      AND status NOT IN ('disconnected','paused')`;
  if (!row) throw new Error("Active Microsoft Entra connection was not found.");
  return row;
}

async function cursor(connectionId: string, resource: "users" | "groups") {
  const sql = getDatabase();
  const [row] = await sql<
    Array<{ deltaLink: string }>
  >`SELECT delta_link AS "deltaLink" FROM entra_sync_cursors WHERE connection_id=${connectionId} AND resource_type=${resource}`;
  return row?.deltaLink;
}

async function saveCursor(
  connectionId: string,
  resource: "users" | "groups",
  deltaLink?: string,
) {
  if (!deltaLink) return;
  const sql = getDatabase();
  await sql`INSERT INTO entra_sync_cursors(connection_id,resource_type,delta_link) VALUES(${connectionId},${resource},${deltaLink}) ON CONFLICT(connection_id,resource_type) DO UPDATE SET delta_link=excluded.delta_link,updated_at=now()`;
}

async function stageObject(
  connection: Connection,
  type: "user" | "group" | "team",
  externalId: string,
  displayName: string,
  payload: unknown,
  removed: boolean,
) {
  const sql = getDatabase();
  await sql`INSERT INTO entra_directory_objects(connection_id,organization_id,object_type,external_id,display_name,payload,payload_hash,deleted_at)
    VALUES(${connection.id},${connection.organizationId},${type},${externalId},${displayName},${sql.json(json(payload))},${digest(payload)},${removed ? new Date() : null})
    ON CONFLICT(connection_id,object_type,external_id) DO UPDATE SET display_name=excluded.display_name,payload=excluded.payload,payload_hash=excluded.payload_hash,deleted_at=excluded.deleted_at,last_seen_at=now()`;
}

async function ensureUser(
  connection: Connection,
  user: EntraUser,
  effectiveAt: Date,
) {
  const sql = getDatabase();
  const mapping = await mappedDirectoryValues(
    connection.sourceId,
    "user",
    user,
  );
  const principal = String(
    mapping.mapped["identity.email"] ||
      user.mail ||
      user.userPrincipalName ||
      "",
  )
    .trim()
    .toLowerCase();
  const [reference] = await sql<
    Array<{ userId: string }>
  >`SELECT user_id AS "userId" FROM organization_person_references WHERE source_id=${connection.sourceId} AND external_id=${user.id}`;
  let userId = reference?.userId;
  if (!userId && principal) {
    const [existing] = await sql<
      Array<{ id: string }>
    >`SELECT id FROM users WHERE email=${principal}`;
    userId = existing?.id;
  }
  if (!userId) {
    if (!principal)
      throw new Error("User has no mail address or user principal name.");
    const passwordHash = await hash(randomUUID(), 10);
    const [created] = await sql<
      Array<{ id: string }>
    >`INSERT INTO users(name,email,password_hash) VALUES(${String(user.displayName || principal).slice(0, 80)},${principal},${passwordHash}) RETURNING id`;
    userId = created.id;
  }
  mapping.mapped=await enforceFieldSourcePriority({organizationId:connection.organizationId,entityType:"person",entityId:userId,sourceId:connection.sourceId,values:mapping.mapped});
  await sql.begin(async (tx) => {
    await tx`UPDATE users SET name=${String(mapping.mapped["identity.name"] || user.displayName || principal).slice(0, 80)},updated_at=now() WHERE id=${userId}`;
    await tx`INSERT INTO organization_memberships(organization_id,user_id,role,active) VALUES(${connection.organizationId},${userId},'participant',${user.accountEnabled !== false}) ON CONFLICT(organization_id,user_id) DO UPDATE SET active=excluded.active`;
    await tx`INSERT INTO organization_person_references(organization_id,user_id,source_id,external_id,external_principal,raw_data) VALUES(${connection.organizationId},${userId},${connection.sourceId},${user.id},${principal || null},${tx.json(json(user))}) ON CONFLICT(source_id,external_id) DO UPDATE SET user_id=excluded.user_id,external_principal=excluded.external_principal,raw_data=excluded.raw_data,last_seen_at=now()`;
    const attrs = {
      preferredLanguage: user.preferredLanguage ?? null,
      department: user.department ?? null,
      extensions: extractEntraExtensions(user, connection.extensionFields),
    };
    const [current] = await tx<
      Array<{
        jobTitle: string | null;
        employeeNumber: string | null;
        employmentType: string | null;
        employmentStatus: string;
        location: string | null;
        attributes: Record<string, unknown>;
      }>
    >`SELECT job_title AS "jobTitle",employee_number AS "employeeNumber",employment_type AS "employmentType",employment_status AS "employmentStatus",location,attributes FROM organization_employee_profiles WHERE organization_id=${connection.organizationId} AND user_id=${userId} AND effective_until IS NULL`;
    const profile = {
      jobTitle:
        String(mapping.mapped["profile.jobTitle"] ?? user.jobTitle ?? "") ||
        null,
      employeeNumber:
        String(
          mapping.mapped["profile.employeeNumber"] ?? user.employeeId ?? "",
        ) || null,
      employmentType:
        String(
          mapping.mapped["profile.employmentType"] ?? user.employeeType ?? "",
        ) || null,
      employmentStatus: user.accountEnabled === false ? "inactive" : "active",
      location:
        String(
          mapping.mapped["profile.location"] ?? user.officeLocation ?? "",
        ) || null,
      attributes: {
        ...attrs,
        mapped: mapping.mapped,
        mappingErrors: mapping.errors,
      },
    };
    if (!current || digest(current) !== digest(profile)) {
      await tx`UPDATE organization_employee_profiles SET effective_until=${effectiveAt} WHERE organization_id=${connection.organizationId} AND user_id=${userId} AND effective_until IS NULL AND effective_from<${effectiveAt}`;
      await tx`INSERT INTO organization_employee_profiles(organization_id,user_id,job_title,employee_number,employment_type,employment_status,location,attributes,effective_from,source_id) VALUES(${connection.organizationId},${userId},${profile.jobTitle},${profile.employeeNumber},${profile.employmentType},${profile.employmentStatus},${profile.location},${tx.json(json(attrs))},${effectiveAt},${connection.sourceId})`;
    }
  });
  await recordDirectoryFieldProvenance({
    organizationId: connection.organizationId,
    entityType: "person",
    entityId: userId,
    sourceId: connection.sourceId,
    externalObjectId: user.id,
    values: mapping.mapped,
    effectiveAt,
  });
  return userId;
}

async function deactivateUser(
  connection: Connection,
  externalId: string,
  effectiveAt: Date,
) {
  const sql = getDatabase();
  const [ref] = await sql<
    Array<{ userId: string }>
  >`SELECT user_id AS "userId" FROM organization_person_references WHERE source_id=${connection.sourceId} AND external_id=${externalId}`;
  if (!ref) return;
  await sql.begin(async (tx) => {
    await tx`UPDATE organization_memberships SET active=false WHERE organization_id=${connection.organizationId} AND user_id=${ref.userId}`;
    await tx`UPDATE organization_employee_profiles SET effective_until=${effectiveAt} WHERE organization_id=${connection.organizationId} AND user_id=${ref.userId} AND source_id=${connection.sourceId} AND effective_until IS NULL AND effective_from<${effectiveAt}`;
    await tx`UPDATE organization_unit_memberships SET effective_until=${effectiveAt} WHERE organization_id=${connection.organizationId} AND user_id=${ref.userId} AND source_id=${connection.sourceId} AND effective_until IS NULL AND effective_from<${effectiveAt}`;
    await tx`UPDATE organization_reporting_relationships SET effective_until=${effectiveAt} WHERE organization_id=${connection.organizationId} AND (manager_user_id=${ref.userId} OR report_user_id=${ref.userId}) AND source_id=${connection.sourceId} AND effective_until IS NULL AND effective_from<${effectiveAt}`;
  });
}

async function ensureUnit(
  connection: Connection,
  group: EntraGroup,
  effectiveAt: Date,
) {
  const sql = getDatabase(),
    kindKey = classifyEntraGroup(group),
    removed = Boolean(group["@removed"]);
  const [ref] = await sql<
    Array<{ unitId: string }>
  >`SELECT unit_id AS "unitId" FROM organization_unit_references WHERE source_id=${connection.sourceId} AND external_type='entra_group' AND external_id=${group.id}`;
  if (removed) {
    if (ref)
      await sql`UPDATE organization_units SET status='archived',effective_until=${effectiveAt},updated_at=now() WHERE id=${ref.unitId}`;
    return ref?.unitId;
  }
  let unitId = ref?.unitId;
  const name = String(group.displayName || "Unnamed Microsoft group").slice(
    0,
    160,
  );
  const [kind] = await sql<
    Array<{ id: string }>
  >`SELECT id FROM organization_unit_kinds WHERE organization_id=${connection.organizationId} AND key=${kindKey}`;
  if (!kind)
    throw new Error(`Organization unit kind ${kindKey} is unavailable.`);
  if (!unitId) {
    const [unit] = await sql<
      Array<{ id: string }>
    >`INSERT INTO organization_units(organization_id,kind_id,name,description,source_id,effective_from,metadata) VALUES(${connection.organizationId},${kind.id},${name},${group.description ?? ""},${connection.sourceId},${effectiveAt},${sql.json({ mail: group.mail ?? null })}) RETURNING id`;
    unitId = unit.id;
    await sql`INSERT INTO organization_unit_references(unit_id,source_id,external_type,external_id,raw_data) VALUES(${unitId},${connection.sourceId},'entra_group',${group.id},${sql.json(json(group))})`;
    await sql`INSERT INTO organization_unit_versions(unit_id,organization_id,kind_id,name,description,status,effective_from,source_id,change_reason,snapshot) VALUES(${unitId},${connection.organizationId},${kind.id},${name},${group.description ?? ""},'active',${effectiveAt},${connection.sourceId},'Imported from Microsoft Entra',${sql.json(json(group))})`;
  } else {
    const [current] = await sql<
      Array<{ kindId: string; name: string; description: string }>
    >`SELECT kind_id AS "kindId",name,description FROM organization_units WHERE id=${unitId}`;
    if (
      current &&
      (current.kindId !== kind.id ||
        current.name !== name ||
        current.description !== (group.description ?? ""))
    ) {
      await sql.begin(async (tx) => {
        await tx`UPDATE organization_unit_versions SET effective_until=${effectiveAt} WHERE unit_id=${unitId} AND effective_until IS NULL AND effective_from<${effectiveAt}`;
        await tx`UPDATE organization_units SET kind_id=${kind.id},name=${name},description=${group.description ?? ""},status='active',effective_until=NULL,updated_at=now() WHERE id=${unitId}`;
        await tx`INSERT INTO organization_unit_versions(unit_id,organization_id,kind_id,name,description,status,effective_from,source_id,change_reason,snapshot) VALUES(${unitId},${connection.organizationId},${kind.id},${name},${group.description ?? ""},'active',${effectiveAt},${connection.sourceId},'Synchronized from Microsoft Entra',${tx.json(json(group))})`;
      });
    }
    await sql`UPDATE organization_unit_references SET raw_data=${sql.json(json(group))},last_seen_at=now() WHERE source_id=${connection.sourceId} AND external_type='entra_group' AND external_id=${group.id}`;
  }
  return unitId;
}

async function applyGroupMembers(
  connection: Connection,
  group: EntraGroup,
  unitId: string,
  effectiveAt: Date,
) {
  const sql = getDatabase();
  const changes = group["members@delta"] ?? group.members ?? [];
  for (const member of changes) {
    if (member["@odata.type"] && !member["@odata.type"].endsWith("user"))
      continue;
    const removed = Boolean(member["@removed"]);
    await sql`INSERT INTO entra_group_memberships(connection_id,group_external_id,member_external_id,removed_at) VALUES(${connection.id},${group.id},${member.id},${removed ? effectiveAt : null}) ON CONFLICT(connection_id,group_external_id,member_external_id) DO UPDATE SET removed_at=excluded.removed_at,last_seen_at=now()`;
    const [ref] = await sql<
      Array<{ userId: string }>
    >`SELECT user_id AS "userId" FROM organization_person_references WHERE source_id=${connection.sourceId} AND external_id=${member.id}`;
    if (!ref) continue;
    if (removed)
      await sql`UPDATE organization_unit_memberships SET effective_until=${effectiveAt} WHERE unit_id=${unitId} AND user_id=${ref.userId} AND source_id=${connection.sourceId} AND effective_until IS NULL AND effective_from<${effectiveAt}`;
    else
      await sql`INSERT INTO organization_unit_memberships(organization_id,unit_id,user_id,membership_role,effective_from,source_id,external_id) VALUES(${connection.organizationId},${unitId},${ref.userId},'member',${effectiveAt},${connection.sourceId},${group.id || ""}) ON CONFLICT(unit_id,user_id,membership_role) WHERE effective_until IS NULL DO NOTHING`;
  }
}

async function syncManagers(
  connection: Connection,
  users: EntraUser[],
  token: string,
  effectiveAt: Date,
) {
  const sql = getDatabase();
  for (let offset = 0; offset < users.length; offset += 20) {
    const batchUsers = users
      .slice(offset, offset + 20)
      .filter((u) => !u["@removed"]);
    if (!batchUsers.length) continue;
    const response = await fetch("https://graph.microsoft.com/v1.0/$batch", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        requests: batchUsers.map((u, i) => ({
          id: String(i),
          method: "GET",
          url: `/users/${encodeURIComponent(u.id)}/manager?$select=id`,
        })),
      }),
    });
    if (!response.ok)
      throw new Error(
        `Microsoft Graph manager batch failed (${response.status}).`,
      );
    const body = (await response.json()) as {
      responses: Array<{ id: string; status: number; body?: { id?: string } }>;
    };
    for (const item of body.responses) {
      const reportExternalId = batchUsers[Number(item.id)]?.id;
      if (!reportExternalId) continue;
      const [report] = await sql<
        Array<{ userId: string }>
      >`SELECT user_id AS "userId" FROM organization_person_references WHERE source_id=${connection.sourceId} AND external_id=${reportExternalId}`;
      const managerExternalId = item.status === 200 ? item.body?.id : undefined;
      const [manager] = managerExternalId
        ? await sql<
            Array<{ userId: string }>
          >`SELECT user_id AS "userId" FROM organization_person_references WHERE source_id=${connection.sourceId} AND external_id=${managerExternalId}`
        : [];
      if (!report) continue;
      const [current] = await sql<
        Array<{ id: string; managerUserId: string }>
      >`SELECT id,manager_user_id AS "managerUserId" FROM organization_reporting_relationships WHERE organization_id=${connection.organizationId} AND report_user_id=${report.userId} AND relationship_type='manager' AND effective_until IS NULL`;
      if (current && current.managerUserId !== manager?.userId)
        await sql`UPDATE organization_reporting_relationships SET effective_until=${effectiveAt} WHERE id=${current.id} AND effective_from<${effectiveAt}`;
      if (
        manager &&
        manager.userId !== report.userId &&
        current?.managerUserId !== manager.userId
      )
        await sql`INSERT INTO organization_reporting_relationships(organization_id,manager_user_id,report_user_id,relationship_type,effective_from,source_id,external_id) VALUES(${connection.organizationId},${manager.userId},${report.userId},'manager',${effectiveAt},${connection.sourceId},${reportExternalId}) ON CONFLICT(organization_id,report_user_id,relationship_type) WHERE effective_until IS NULL DO NOTHING`;
    }
  }
}

export async function runEntraSync(
  connectionId: string,
  organizationId: string,
  requestedBy: string,
  mode: SyncMode,
) {
  const sql = getDatabase(),
    connection = await connectionFor(connectionId, organizationId),
    effectiveAt = new Date();
  const [run] = await sql<
    Array<{ id: string }>
  >`INSERT INTO entra_sync_runs(connection_id,organization_id,requested_by,mode) VALUES(${connection.id},${organizationId},${requestedBy},${mode}) RETURNING id`;
  await sql`UPDATE entra_directory_connections SET status='syncing',last_error=NULL,updated_at=now() WHERE id=${connection.id}`;
  const counters = { users: 0, groups: 0, teams: 0, deleted: 0, issues: 0 };
  try {
    const token = await getEntraAppToken(connection.tenantId);
    const userCursor =
      mode === "delta" ? await cursor(connection.id, "users") : undefined;
    const fields = [
      ...DEFAULT_USER_FIELDS,
      ...connection.extensionFields,
    ].filter((v, i, a) => a.indexOf(v) === i);
    const userUrl =
      userCursor ||
      `https://graph.microsoft.com/v1.0/users/delta?$select=${encodeURIComponent(fields.join(","))}`;
    const userResult = await graphCollection<EntraUser>(userUrl, token);
    const removalCount = userResult.values.filter((user) =>
      Boolean(user["@removed"]),
    ).length;
    if (removalCount) {
      const [baseline] = await sql<
          Array<{ count: number }>
        >`SELECT count(*)::int AS count FROM organization_person_references WHERE source_id=${connection.sourceId}`,
        [protection] = await sql<
          Array<{ maxPercent: number; maxCount: number }>
        >`SELECT max_deactivation_percent::float AS "maxPercent",max_deactivation_count AS "maxCount" FROM organization_data_protection_policies WHERE organization_id=${organizationId}`,
        percent = baseline?.count ? (removalCount / baseline.count) * 100 : 0;
      if (
        removalCount > (protection?.maxCount ?? 25) ||
        percent > (protection?.maxPercent ?? 10)
      ) {
        await sql`INSERT INTO directory_sync_audit_events(organization_id,source_id,actor_user_id,run_id,event_type,severity,counts) VALUES(${organizationId},${connection.sourceId},${requestedBy},${run.id},'entra.mass_deactivation_blocked','critical',${sql.json({ removalCount, percent })})`;
        throw new Error(
          `Safety stop: Microsoft requested ${removalCount} deactivations (${percent.toFixed(1)}%). Administrator review is required.`,
        );
      }
    }
    for (const user of userResult.values) {
      const removed = Boolean(user["@removed"]);
      await stageObject(
        connection,
        "user",
        user.id,
        String(user.displayName || ""),
        user,
        removed,
      );
      if (removed) {
        counters.deleted++;
        if (mode !== "preview")
          await deactivateUser(connection, user.id, effectiveAt);
      } else {
        counters.users++;
        if (mode !== "preview")
          try {
            await ensureUser(connection, user, effectiveAt);
          } catch (error) {
            counters.issues++;
            await sql`INSERT INTO entra_sync_issues(connection_id,run_id,severity,object_type,external_id,code,message) VALUES(${connection.id},${run.id},'warning','user',${user.id},'USER_NOT_IMPORTED',${error instanceof Error ? error.message : "User import failed."})`;
          }
      }
    }
    if (mode !== "preview") {
      await saveCursor(connection.id, "users", userResult.deltaLink);
      if (connection.syncManagers)
        await syncManagers(connection, userResult.values, token, effectiveAt);
    }
    if (connection.syncGroups) {
      const groupCursor =
        mode === "delta" ? await cursor(connection.id, "groups") : undefined;
      const groupUrl =
        groupCursor ||
        "https://graph.microsoft.com/v1.0/groups/delta?$select=id,displayName,description,mail,mailEnabled,securityEnabled,groupTypes,resourceProvisioningOptions,members";
      const groupResult = await graphCollection<EntraGroup>(groupUrl, token);
      for (const group of groupResult.values) {
        const kind = classifyEntraGroup(group),
          removed = Boolean(group["@removed"]);
        counters[kind === "team" ? "teams" : "groups"]++;
        if (removed) counters.deleted++;
        await stageObject(
          connection,
          kind === "team" ? "team" : "group",
          group.id,
          String(group.displayName || ""),
          group,
          removed,
        );
        if (mode !== "preview") {
          const unitId = await ensureUnit(connection, group, effectiveAt);
          if (unitId && !removed)
            await applyGroupMembers(connection, group, unitId, effectiveAt);
        }
      }
      if (mode === "reconcile") {
        await sql`UPDATE entra_group_memberships SET removed_at=${effectiveAt} WHERE connection_id=${connection.id} AND removed_at IS NULL AND last_seen_at<${effectiveAt}`;
        await sql`UPDATE organization_unit_memberships um SET effective_until=${effectiveAt} FROM organization_unit_references ur,organization_person_references pr WHERE ur.unit_id=um.unit_id AND ur.source_id=${connection.sourceId} AND ur.external_type='entra_group' AND pr.user_id=um.user_id AND pr.source_id=${connection.sourceId} AND um.source_id=${connection.sourceId} AND um.effective_until IS NULL AND um.effective_from<${effectiveAt} AND NOT EXISTS(SELECT 1 FROM entra_group_memberships gm WHERE gm.connection_id=${connection.id} AND gm.group_external_id=ur.external_id AND gm.member_external_id=pr.external_id AND gm.removed_at IS NULL)`;
      }
      if (mode !== "preview")
        await saveCursor(connection.id, "groups", groupResult.deltaLink);
    }
    await sql`UPDATE entra_sync_runs SET status='completed',counters=${sql.json(counters)},completed_at=now() WHERE id=${run.id}`;
    await sql`UPDATE entra_directory_connections SET status='connected',last_error=NULL,last_delta_sync_at=CASE WHEN ${mode}='delta' THEN now() ELSE last_delta_sync_at END,last_full_sync_at=CASE WHEN ${mode} IN ('full','reconcile') THEN now() ELSE last_full_sync_at END,updated_at=now() WHERE id=${connection.id}`;
    await sql`UPDATE organization_directory_sources SET status='active',last_synced_at=now(),updated_at=now() WHERE id=${connection.sourceId}`;
    await sql`INSERT INTO directory_sync_audit_events(organization_id,source_id,actor_user_id,run_id,event_type,counts) VALUES(${organizationId},${connection.sourceId},${requestedBy},${run.id},'entra.sync.completed',${sql.json(counters)})`;
    return { runId: run.id, counters };
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Microsoft Entra synchronization failed.";
    const status = (error as { status?: number }).status;
    if (status === 410)
      await sql`DELETE FROM entra_sync_cursors WHERE connection_id=${connection.id}`;
    await sql`UPDATE entra_sync_runs SET status='failed',error=${message},counters=${sql.json(counters)},completed_at=now() WHERE id=${run.id}`;
    await sql`UPDATE entra_directory_connections SET status='error',last_error=${status === 410 ? "Microsoft expired the delta cursor. Run a full synchronization to recover." : message},updated_at=now() WHERE id=${connection.id}`;
    if (status === 410 && mode === "delta")
      return runEntraSync(connectionId, organizationId, requestedBy, "full");
    throw error;
  }
}

export async function createEntraConnection(
  organizationId: string,
  userId: string,
  tenantId: string,
  tenantName: string,
) {
  const sql = getDatabase();
  return sql.begin(async (tx) => {
    const [source] = await tx<
      Array<{ id: string }>
    >`INSERT INTO organization_directory_sources(organization_id,source_type,display_name,external_tenant_id,authoritative_fields) VALUES(${organizationId},'microsoft_entra',${tenantName},${tenantId},ARRAY['identity','employment','manager','groups']) ON CONFLICT(organization_id,source_type,display_name) DO UPDATE SET external_tenant_id=excluded.external_tenant_id,status='active',updated_at=now() RETURNING id`;
    const [connection] = await tx<
      Array<{ id: string }>
    >`INSERT INTO entra_directory_connections(organization_id,source_id,tenant_id,tenant_name,status,client_id,consented_by,consented_at) VALUES(${organizationId},${source.id},${tenantId},${tenantName},'connected',${process.env.MICROSOFT_ENTRA_CLIENT_ID ?? null},${userId},now()) ON CONFLICT(organization_id,tenant_id) DO UPDATE SET status='connected',consented_by=excluded.consented_by,consented_at=now(),last_error=NULL,updated_at=now() RETURNING id`;
    return connection.id;
  });
}
