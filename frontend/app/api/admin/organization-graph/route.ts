import { NextResponse } from "next/server";
import { z } from "zod";
import { getDatabase } from "@/lib/db";
import { getSession } from "@/lib/session";
import {
  createUnit,
  createUnitKind,
  endReportingRelationship,
  endUnitMembership,
  setEmployeeProfile,
  setReportingRelationship,
  setUnitMembership,
  updateUnit,
} from "@/lib/organization-graph";

const effective = z.coerce
  .date()
  .refine(
    (value) => value.getTime() <= Date.now() + 300_000,
    "Effective time cannot be in the future.",
  );
const body = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("kind.create"),
    key: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z][a-z0-9_]{1,49}$/),
    label: z.string().trim().min(2).max(80),
    description: z.string().trim().max(500).default(""),
    icon: z.string().trim().min(1).max(4).default("○"),
  }),
  z.object({
    action: z.literal("unit.create"),
    kindId: z.string().uuid(),
    parentUnitId: z.string().uuid().nullable(),
    name: z.string().trim().min(2).max(160),
    description: z.string().trim().max(1000).default(""),
    effectiveFrom: effective,
  }),
  z.object({
    action: z.literal("unit.update"),
    unitId: z.string().uuid(),
    kindId: z.string().uuid(),
    parentUnitId: z.string().uuid().nullable(),
    name: z.string().trim().min(2).max(160),
    description: z.string().trim().max(1000),
    status: z.enum(["active", "archived"]),
    effectiveFrom: effective,
    reason: z.string().trim().min(2).max(500),
  }),
  z.object({
    action: z.literal("membership.set"),
    unitId: z.string().uuid(),
    userId: z.string().uuid(),
    role: z.string().trim().min(2).max(80),
    isPrimary: z.boolean(),
    effectiveFrom: effective,
  }),
  z.object({
    action: z.literal("membership.end"),
    membershipId: z.string().uuid(),
    effectiveUntil: effective,
  }),
  z.object({
    action: z.literal("reporting.set"),
    managerUserId: z.string().uuid(),
    reportUserId: z.string().uuid(),
    relationshipType: z.enum([
      "manager",
      "dotted_line",
      "mentor",
      "functional_lead",
    ]),
    effectiveFrom: effective,
  }),
  z.object({
    action: z.literal("reporting.end"),
    relationshipId: z.string().uuid(),
    effectiveUntil: effective,
  }),
  z.object({
    action: z.literal("profile.set"),
    userId: z.string().uuid(),
    jobTitle: z.string().trim().max(160).nullable(),
    employeeNumber: z.string().trim().max(100).nullable(),
    employmentType: z.string().trim().max(100).nullable(),
    employmentStatus: z.string().trim().min(2).max(100),
    location: z.string().trim().max(160).nullable(),
    timezone: z.string().trim().max(100).nullable(),
    costCenter: z.string().trim().max(100).nullable(),
    attributes: z.record(z.string(), z.unknown()),
    effectiveFrom: effective,
  }),
]);
async function administrator() {
  const session = await getSession();
  return session && ["owner", "admin"].includes(session.role) ? session : null;
}

export async function GET(request: Request) {
  const session = await administrator();
  if (!session)
    return NextResponse.json(
      { error: "Administrator access required." },
      { status: 403 },
    );
  const sql = getDatabase(),
    atParam = new URL(request.url).searchParams.get("at"),
    at =
      atParam && z.coerce.date().safeParse(atParam).success
        ? new Date(atParam)
        : null;
  const [
    kinds,
    sources,
    members,
    units,
    memberships,
    relationships,
    profiles,
    events,
  ] = await Promise.all([
    sql`SELECT id,key,label,description,icon,is_system AS "isSystem" FROM organization_unit_kinds WHERE organization_id=${session.organizationId} ORDER BY is_system DESC,label`,
    sql`SELECT id,source_type AS "sourceType",display_name AS "displayName",status,authoritative_fields AS "authoritativeFields",last_synced_at AS "lastSyncedAt" FROM organization_directory_sources WHERE organization_id=${session.organizationId} ORDER BY display_name`,
    sql`SELECT u.id,u.name,u.email,om.role::text AS "applicationRole",om.active FROM organization_memberships om JOIN users u ON u.id=om.user_id WHERE om.organization_id=${session.organizationId} ORDER BY u.name`,
    at
      ? sql`SELECT DISTINCT ON(v.unit_id) v.unit_id AS id,v.kind_id AS "kindId",k.key AS "kindKey",k.label AS "kindLabel",k.icon,v.parent_unit_id AS "parentUnitId",v.name,v.description,v.status,v.effective_from AS "effectiveFrom",v.effective_until AS "effectiveUntil",s.display_name AS "sourceName" FROM organization_unit_versions v JOIN organization_unit_kinds k ON k.id=v.kind_id LEFT JOIN organization_directory_sources s ON s.id=v.source_id WHERE v.organization_id=${session.organizationId} AND v.effective_from<=${at} AND (v.effective_until IS NULL OR v.effective_until>${at}) ORDER BY v.unit_id,v.effective_from DESC`
      : sql`SELECT u.id,u.kind_id AS "kindId",k.key AS "kindKey",k.label AS "kindLabel",k.icon,u.parent_unit_id AS "parentUnitId",u.name,u.description,u.status,u.effective_from AS "effectiveFrom",u.effective_until AS "effectiveUntil",s.display_name AS "sourceName" FROM organization_units u JOIN organization_unit_kinds k ON k.id=u.kind_id LEFT JOIN organization_directory_sources s ON s.id=u.source_id WHERE u.organization_id=${session.organizationId} ORDER BY u.name`,
    sql`SELECT um.id,um.unit_id AS "unitId",um.user_id AS "userId",u.name AS "userName",um.membership_role AS role,um.is_primary AS "isPrimary",um.effective_from AS "effectiveFrom",um.effective_until AS "effectiveUntil",s.display_name AS "sourceName" FROM organization_unit_memberships um JOIN users u ON u.id=um.user_id LEFT JOIN organization_directory_sources s ON s.id=um.source_id WHERE um.organization_id=${session.organizationId} AND (${at}::timestamptz IS NULL AND um.effective_until IS NULL OR ${at}::timestamptz IS NOT NULL AND um.effective_from<=${at} AND (um.effective_until IS NULL OR um.effective_until>${at})) ORDER BY u.name`,
    sql`SELECT r.id,r.manager_user_id AS "managerUserId",mu.name AS "managerName",r.report_user_id AS "reportUserId",ru.name AS "reportName",r.relationship_type AS "relationshipType",r.effective_from AS "effectiveFrom",r.effective_until AS "effectiveUntil",s.display_name AS "sourceName" FROM organization_reporting_relationships r JOIN users mu ON mu.id=r.manager_user_id JOIN users ru ON ru.id=r.report_user_id LEFT JOIN organization_directory_sources s ON s.id=r.source_id WHERE r.organization_id=${session.organizationId} AND (${at}::timestamptz IS NULL AND r.effective_until IS NULL OR ${at}::timestamptz IS NOT NULL AND r.effective_from<=${at} AND (r.effective_until IS NULL OR r.effective_until>${at})) ORDER BY mu.name,ru.name`,
    sql`SELECT p.id,p.user_id AS "userId",u.name AS "userName",p.job_title AS "jobTitle",p.employee_number AS "employeeNumber",p.employment_type AS "employmentType",p.employment_status AS "employmentStatus",p.location,p.timezone,p.cost_center AS "costCenter",p.attributes,p.effective_from AS "effectiveFrom",p.effective_until AS "effectiveUntil",s.display_name AS "sourceName" FROM organization_employee_profiles p JOIN users u ON u.id=p.user_id LEFT JOIN organization_directory_sources s ON s.id=p.source_id WHERE p.organization_id=${session.organizationId} AND (${at}::timestamptz IS NULL AND p.effective_until IS NULL OR ${at}::timestamptz IS NOT NULL AND p.effective_from<=${at} AND (p.effective_until IS NULL OR p.effective_until>${at})) ORDER BY u.name`,
    sql`SELECT e.id,e.entity_type AS "entityType",e.entity_id AS "entityId",e.event_type AS "eventType",e.effective_at AS "effectiveAt",e.before_value AS "beforeValue",e.after_value AS "afterValue",COALESCE(u.name,s.display_name,'System') AS actor FROM organization_graph_events e LEFT JOIN users u ON u.id=e.actor_user_id LEFT JOIN organization_directory_sources s ON s.id=e.source_id WHERE e.organization_id=${session.organizationId} ORDER BY e.effective_at DESC,e.created_at DESC LIMIT 200`,
  ]);
  return NextResponse.json({
    at: at?.toISOString() ?? null,
    kinds,
    sources,
    members,
    units,
    memberships,
    relationships,
    profiles,
    events,
  });
}

export async function POST(request: Request) {
  const session = await administrator();
  if (!session)
    return NextResponse.json(
      { error: "Administrator access required." },
      { status: 403 },
    );
  const parsed = body.safeParse(await request.json());
  if (!parsed.success)
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid hierarchy change." },
      { status: 400 },
    );
  const d = parsed.data,
    actor = { organizationId: session.organizationId, userId: session.userId };
  try {
    if (d.action === "kind.create") await createUnitKind(actor, d);
    if (d.action === "unit.create") await createUnit(actor, d);
    if (d.action === "unit.update") await updateUnit(actor, d);
    if (d.action === "membership.set") await setUnitMembership(actor, d);
    if (d.action === "membership.end") await endUnitMembership(actor, d);
    if (d.action === "reporting.set") await setReportingRelationship(actor, d);
    if (d.action === "reporting.end") await endReportingRelationship(actor, d);
    if (d.action === "profile.set") await setEmployeeProfile(actor, d);
    return NextResponse.json({ ok: true });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Hierarchy change failed.";
    const conflict = /cycle|already|duplicate|unique/i.test(message);
    return NextResponse.json(
      { error: message },
      { status: conflict ? 409 : 400 },
    );
  }
}
