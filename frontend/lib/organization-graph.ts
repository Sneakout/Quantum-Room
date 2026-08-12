import "server-only";
import { getDatabase } from "@/lib/db";

const asJson = (value: unknown) => JSON.parse(JSON.stringify(value));
type Actor = { organizationId: string; userId: string };

async function manualSource(organizationId: string) {
  const sql = getDatabase();
  const [source] = await sql<
    Array<{ id: string }>
  >`INSERT INTO organization_directory_sources(organization_id,source_type,display_name) VALUES(${organizationId},'manual','Quantum Room') ON CONFLICT(organization_id,source_type,display_name) DO UPDATE SET updated_at=now() RETURNING id`;
  return source.id;
}
async function assertMember(organizationId: string, userId: string) {
  const sql = getDatabase();
  const [member] =
    await sql`SELECT 1 FROM organization_memberships WHERE organization_id=${organizationId} AND user_id=${userId} AND active`;
  if (!member)
    throw new Error("Employee is not an active organization member.");
}

export async function createUnitKind(
  actor: Actor,
  input: { key: string; label: string; description: string; icon: string },
) {
  const sql = getDatabase();
  const [kind] = await sql<
    Array<{ id: string }>
  >`INSERT INTO organization_unit_kinds(organization_id,key,label,description,icon) VALUES(${actor.organizationId},${input.key},${input.label},${input.description},${input.icon}) RETURNING id`;
  await sql`INSERT INTO organization_graph_events(organization_id,actor_user_id,entity_type,entity_id,event_type,after_value) VALUES(${actor.organizationId},${actor.userId},'unit_kind',${kind.id},'unit_kind.created',${sql.json(asJson(input))})`;
  return kind.id;
}

export async function createUnit(
  actor: Actor,
  input: {
    kindId: string;
    parentUnitId: string | null;
    name: string;
    description: string;
    effectiveFrom: Date;
  },
) {
  const sql = getDatabase(),
    sourceId = await manualSource(actor.organizationId);
  if (input.parentUnitId) {
    const [parent] =
      await sql`SELECT 1 FROM organization_units WHERE id=${input.parentUnitId} AND organization_id=${actor.organizationId} AND status='active'`;
    if (!parent) throw new Error("Parent unit was not found.");
  }
  return sql.begin(async (tx) => {
    const [unit] = await tx<
      Array<{ id: string }>
    >`INSERT INTO organization_units(organization_id,kind_id,parent_unit_id,name,description,effective_from,source_id,created_by) SELECT ${actor.organizationId},k.id,${input.parentUnitId},${input.name},${input.description},${input.effectiveFrom},${sourceId},${actor.userId} FROM organization_unit_kinds k WHERE k.id=${input.kindId} AND k.organization_id=${actor.organizationId} RETURNING id`;
    if (!unit) throw new Error("Unit type was not found.");
    const snapshot = { ...input, sourceId };
    await tx`INSERT INTO organization_unit_versions(unit_id,organization_id,kind_id,parent_unit_id,name,description,status,effective_from,source_id,changed_by,change_reason,snapshot) VALUES(${unit.id},${actor.organizationId},${input.kindId},${input.parentUnitId},${input.name},${input.description},'active',${input.effectiveFrom},${sourceId},${actor.userId},'Created manually',${tx.json(asJson(snapshot))})`;
    await tx`INSERT INTO organization_graph_events(organization_id,actor_user_id,source_id,entity_type,entity_id,event_type,effective_at,after_value) VALUES(${actor.organizationId},${actor.userId},${sourceId},'unit',${unit.id},'unit.created',${input.effectiveFrom},${tx.json(asJson(snapshot))})`;
    return unit.id;
  });
}

export async function updateUnit(
  actor: Actor,
  input: {
    unitId: string;
    kindId: string;
    parentUnitId: string | null;
    name: string;
    description: string;
    status: "active" | "archived";
    effectiveFrom: Date;
    reason: string;
  },
) {
  const sql = getDatabase(),
    sourceId = await manualSource(actor.organizationId);
  const [before] = await sql<
    Array<Record<string, unknown> & { id: string }>
  >`SELECT id,kind_id AS "kindId",parent_unit_id AS "parentUnitId",name,description,status FROM organization_units WHERE id=${input.unitId} AND organization_id=${actor.organizationId}`;
  if (!before) throw new Error("Organization unit was not found.");
  if (input.parentUnitId) {
    if (input.parentUnitId === input.unitId)
      throw new Error("A unit cannot be its own parent.");
    const cycle =
      await sql`WITH RECURSIVE ancestors AS(SELECT id,parent_unit_id FROM organization_units WHERE id=${input.parentUnitId} AND organization_id=${actor.organizationId} UNION ALL SELECT u.id,u.parent_unit_id FROM organization_units u JOIN ancestors a ON u.id=a.parent_unit_id) SELECT 1 FROM ancestors WHERE id=${input.unitId}`;
    if (cycle.length)
      throw new Error("This parent would create a hierarchy cycle.");
  }
  const after = {
    kindId: input.kindId,
    parentUnitId: input.parentUnitId,
    name: input.name,
    description: input.description,
    status: input.status,
  };
  await sql.begin(async (tx) => {
    await tx`UPDATE organization_unit_versions SET effective_until=${input.effectiveFrom} WHERE unit_id=${input.unitId} AND effective_until IS NULL AND effective_from<${input.effectiveFrom}`;
    await tx`UPDATE organization_units SET kind_id=${input.kindId},parent_unit_id=${input.parentUnitId},name=${input.name},description=${input.description},status=${input.status},effective_until=${input.status === "archived" ? input.effectiveFrom : null},source_id=${sourceId},updated_at=now() WHERE id=${input.unitId}`;
    await tx`INSERT INTO organization_unit_versions(unit_id,organization_id,kind_id,parent_unit_id,name,description,status,effective_from,effective_until,source_id,changed_by,change_reason,snapshot) VALUES(${input.unitId},${actor.organizationId},${input.kindId},${input.parentUnitId},${input.name},${input.description},${input.status},${input.effectiveFrom},NULL,${sourceId},${actor.userId},${input.reason},${tx.json(asJson(after))})`;
    await tx`INSERT INTO organization_graph_events(organization_id,actor_user_id,source_id,entity_type,entity_id,event_type,effective_at,before_value,after_value) VALUES(${actor.organizationId},${actor.userId},${sourceId},'unit',${input.unitId},${input.status === "archived" ? "unit.archived" : "unit.updated"},${input.effectiveFrom},${tx.json(asJson(before))},${tx.json(asJson(after))})`;
  });
}

export async function setUnitMembership(
  actor: Actor,
  input: {
    unitId: string;
    userId: string;
    role: string;
    isPrimary: boolean;
    effectiveFrom: Date;
  },
) {
  await assertMember(actor.organizationId, input.userId);
  const sql = getDatabase(),
    sourceId = await manualSource(actor.organizationId);
  const [unit] =
    await sql`SELECT 1 FROM organization_units WHERE id=${input.unitId} AND organization_id=${actor.organizationId} AND status='active'`;
  if (!unit) throw new Error("Organization unit was not found.");
  await sql.begin(async (tx) => {
    const before =
      await tx`SELECT id,membership_role AS role,is_primary AS "isPrimary" FROM organization_unit_memberships WHERE unit_id=${input.unitId} AND user_id=${input.userId} AND effective_until IS NULL`;
    await tx`UPDATE organization_unit_memberships SET effective_until=${input.effectiveFrom} WHERE unit_id=${input.unitId} AND user_id=${input.userId} AND effective_until IS NULL AND effective_from<${input.effectiveFrom}`;
    const [membership] = await tx<
      Array<{ id: string }>
    >`INSERT INTO organization_unit_memberships(organization_id,unit_id,user_id,membership_role,is_primary,effective_from,source_id,created_by) VALUES(${actor.organizationId},${input.unitId},${input.userId},${input.role},${input.isPrimary},${input.effectiveFrom},${sourceId},${actor.userId}) RETURNING id`;
    await tx`INSERT INTO organization_graph_events(organization_id,actor_user_id,source_id,entity_type,entity_id,event_type,effective_at,before_value,after_value) VALUES(${actor.organizationId},${actor.userId},${sourceId},'unit_membership',${membership.id},'membership.assigned',${input.effectiveFrom},${tx.json(asJson(before))},${tx.json(asJson(input))})`;
  });
}

export async function endUnitMembership(
  actor: Actor,
  input: { membershipId: string; effectiveUntil: Date },
) {
  const sql = getDatabase();
  const [before] = await sql<
    Array<{ id: string }>
  >`SELECT id FROM organization_unit_memberships WHERE id=${input.membershipId} AND organization_id=${actor.organizationId} AND effective_until IS NULL`;
  if (!before) throw new Error("Active membership was not found.");
  await sql.begin(async (tx) => {
    await tx`UPDATE organization_unit_memberships SET effective_until=${input.effectiveUntil} WHERE id=${input.membershipId}`;
    await tx`INSERT INTO organization_graph_events(organization_id,actor_user_id,entity_type,entity_id,event_type,effective_at,before_value) VALUES(${actor.organizationId},${actor.userId},'unit_membership',${input.membershipId},'membership.ended',${input.effectiveUntil},${tx.json(asJson(before))})`;
  });
}

export async function setReportingRelationship(
  actor: Actor,
  input: {
    managerUserId: string;
    reportUserId: string;
    relationshipType: "manager" | "dotted_line" | "mentor" | "functional_lead";
    effectiveFrom: Date;
  },
) {
  await assertMember(actor.organizationId, input.managerUserId);
  await assertMember(actor.organizationId, input.reportUserId);
  if (input.managerUserId === input.reportUserId)
    throw new Error("An employee cannot report to themselves.");
  const sql = getDatabase(),
    sourceId = await manualSource(actor.organizationId);
  const cycle =
    await sql`WITH RECURSIVE reports(user_id) AS(SELECT ${input.reportUserId}::uuid UNION ALL SELECT r.report_user_id FROM organization_reporting_relationships r JOIN reports p ON r.manager_user_id=p.user_id WHERE r.organization_id=${actor.organizationId} AND r.relationship_type='manager' AND r.effective_until IS NULL) SELECT 1 FROM reports WHERE user_id=${input.managerUserId} LIMIT 1`;
  if (cycle.length)
    throw new Error("This manager assignment would create a reporting cycle.");
  await sql.begin(async (tx) => {
    const before =
      await tx`SELECT id,manager_user_id AS "managerUserId" FROM organization_reporting_relationships WHERE organization_id=${actor.organizationId} AND report_user_id=${input.reportUserId} AND relationship_type=${input.relationshipType} AND effective_until IS NULL`;
    await tx`UPDATE organization_reporting_relationships SET effective_until=${input.effectiveFrom} WHERE organization_id=${actor.organizationId} AND report_user_id=${input.reportUserId} AND relationship_type=${input.relationshipType} AND effective_until IS NULL AND effective_from<${input.effectiveFrom}`;
    const [relationship] = await tx<
      Array<{ id: string }>
    >`INSERT INTO organization_reporting_relationships(organization_id,manager_user_id,report_user_id,relationship_type,effective_from,source_id,created_by) VALUES(${actor.organizationId},${input.managerUserId},${input.reportUserId},${input.relationshipType},${input.effectiveFrom},${sourceId},${actor.userId}) RETURNING id`;
    await tx`INSERT INTO organization_graph_events(organization_id,actor_user_id,source_id,entity_type,entity_id,event_type,effective_at,before_value,after_value) VALUES(${actor.organizationId},${actor.userId},${sourceId},'reporting_relationship',${relationship.id},'reporting.assigned',${input.effectiveFrom},${tx.json(asJson(before))},${tx.json(asJson(input))})`;
  });
}

export async function endReportingRelationship(
  actor: Actor,
  input: { relationshipId: string; effectiveUntil: Date },
) {
  const sql = getDatabase();
  const [row] =
    await sql`UPDATE organization_reporting_relationships SET effective_until=${input.effectiveUntil} WHERE id=${input.relationshipId} AND organization_id=${actor.organizationId} AND effective_until IS NULL RETURNING id`;
  if (!row) throw new Error("Active reporting relationship was not found.");
  await sql`INSERT INTO organization_graph_events(organization_id,actor_user_id,entity_type,entity_id,event_type,effective_at) VALUES(${actor.organizationId},${actor.userId},'reporting_relationship',${input.relationshipId},'reporting.ended',${input.effectiveUntil})`;
}

export async function setEmployeeProfile(
  actor: Actor,
  input: {
    userId: string;
    jobTitle: string | null;
    employeeNumber: string | null;
    employmentType: string | null;
    employmentStatus: string;
    location: string | null;
    timezone: string | null;
    costCenter: string | null;
    attributes: Record<string, unknown>;
    effectiveFrom: Date;
  },
) {
  await assertMember(actor.organizationId, input.userId);
  const sql = getDatabase(),
    sourceId = await manualSource(actor.organizationId);
  await sql.begin(async (tx) => {
    const before =
      await tx`SELECT * FROM organization_employee_profiles WHERE organization_id=${actor.organizationId} AND user_id=${input.userId} AND effective_until IS NULL`;
    await tx`UPDATE organization_employee_profiles SET effective_until=${input.effectiveFrom} WHERE organization_id=${actor.organizationId} AND user_id=${input.userId} AND effective_until IS NULL AND effective_from<${input.effectiveFrom}`;
    const [profile] = await tx<
      Array<{ id: string }>
    >`INSERT INTO organization_employee_profiles(organization_id,user_id,job_title,employee_number,employment_type,employment_status,location,timezone,cost_center,attributes,effective_from,source_id,created_by) VALUES(${actor.organizationId},${input.userId},${input.jobTitle},${input.employeeNumber},${input.employmentType},${input.employmentStatus},${input.location},${input.timezone},${input.costCenter},${tx.json(asJson(input.attributes))},${input.effectiveFrom},${sourceId},${actor.userId}) RETURNING id`;
    await tx`INSERT INTO organization_graph_events(organization_id,actor_user_id,source_id,entity_type,entity_id,event_type,effective_at,before_value,after_value) VALUES(${actor.organizationId},${actor.userId},${sourceId},'employee_profile',${profile.id},'profile.updated',${input.effectiveFrom},${tx.json(asJson(before))},${tx.json(asJson(input))})`;
  });
}
