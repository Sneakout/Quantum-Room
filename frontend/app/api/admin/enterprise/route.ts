import { createHash, randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDatabase } from "@/lib/db";
import { getSession } from "@/lib/session";
import { deliverIntegrationJobs } from "@/lib/integrations";
import { createUnit, setUnitMembership } from "@/lib/organization-graph";
const asJson = (value: unknown) => JSON.parse(JSON.stringify(value));
const schema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("domain"),
    domain: z.string().trim().toLowerCase().min(3).max(253),
  }),
  z.object({ action: z.literal("verify_domain"), domainId: z.string().uuid() }),
  z.object({
    action: z.literal("department"),
    name: z.string().min(2).max(120),
  }),
  z.object({
    action: z.literal("team"),
    name: z.string().min(2).max(120),
    departmentId: z.string().uuid().nullable(),
  }),
  z.object({
    action: z.literal("assign_team"),
    teamId: z.string().uuid(),
    userId: z.string().uuid(),
    isLead: z.boolean(),
  }),
  z.object({
    action: z.literal("role"),
    userId: z.string().uuid(),
    role: z.enum(["owner", "admin", "department_admin", "host", "participant"]),
  }),
  z.object({
    action: z.literal("connection"),
    provider: z.enum([
      "google_calendar",
      "outlook_calendar",
      "slack",
      "teams",
      "email",
      "jira",
      "linear",
      "asana",
      "notion",
      "github",
      "monday",
    ]),
    displayName: z.string().min(2).max(120),
    authType: z.enum(["oauth", "webhook", "api_token", "smtp"]),
    secretRef: z.string().max(200).nullable(),
    config: z.record(z.string(), z.unknown()),
    events: z.array(z.string()).max(20),
  }),
  z.object({
    action: z.literal("identity_provider"),
    provider: z.enum(["google", "microsoft", "saml"]),
    displayName: z.string().min(2).max(120),
    enabled: z.boolean(),
    secretRef: z.string().max(200).nullable(),
    config: z.record(z.string(), z.unknown()),
  }),
  z.object({
    action: z.literal("scim_token"),
    name: z.string().min(2).max(120),
  }),
  z.object({ action: z.literal("deliver") }),
]);
async function admin() {
  const s = await getSession();
  return s && ["owner", "admin"].includes(s.role) ? s : null;
}
export async function GET() {
  const s = await admin();
  if (!s)
    return NextResponse.json(
      { error: "Administrator access required." },
      { status: 403 },
    );
  const sql = getDatabase();
  const [domains, departments, teams, members, connections, idps, jobs, audit] =
    await Promise.all([
      sql`SELECT id,domain,verified_at AS "verifiedAt",is_primary AS "isPrimary",verification_token AS "verificationToken" FROM organization_domains WHERE organization_id=${s.organizationId} ORDER BY domain`,
      sql`SELECT id,name,parent_id AS "parentId" FROM departments WHERE organization_id=${s.organizationId} ORDER BY name`,
      sql`SELECT t.id,t.name,t.department_id AS "departmentId",d.name AS "departmentName",count(tm.user_id)::int AS members FROM teams t LEFT JOIN departments d ON d.id=t.department_id LEFT JOIN team_memberships tm ON tm.team_id=t.id WHERE t.organization_id=${s.organizationId} GROUP BY t.id,d.name ORDER BY t.name`,
      sql`SELECT u.id,u.name,u.email,om.role::text,COALESCE(json_agg(json_build_object('id',t.id,'name',t.name,'lead',tm.is_lead)) FILTER(WHERE t.id IS NOT NULL),'[]') AS teams FROM organization_memberships om JOIN users u ON u.id=om.user_id LEFT JOIN team_memberships tm ON tm.user_id=u.id LEFT JOIN teams t ON t.id=tm.team_id WHERE om.organization_id=${s.organizationId} GROUP BY u.id,om.role ORDER BY u.name`,
      sql`SELECT id,provider,display_name AS "displayName",auth_type AS "authType",status,config,secret_ref AS "secretRef",connected_at AS "connectedAt",last_error AS "lastError" FROM integration_connections WHERE organization_id=${s.organizationId} ORDER BY provider`,
      sql`SELECT id,provider,display_name AS "displayName",enabled,config,secret_ref AS "secretRef",updated_at AS "updatedAt" FROM identity_provider_configs WHERE organization_id=${s.organizationId}`,
      sql`SELECT status,count(*)::int FROM integration_delivery_jobs WHERE organization_id=${s.organizationId} GROUP BY status`,
      sql`SELECT event_type AS "eventType",provider,details,created_at AS "createdAt" FROM enterprise_audit_events WHERE organization_id=${s.organizationId} ORDER BY created_at DESC LIMIT 100`,
    ]);
  return NextResponse.json({
    domains,
    departments,
    teams,
    members,
    connections,
    idps,
    jobs,
    audit,
    scimBaseUrl: `${process.env.APP_URL || "http://localhost:3000"}/api/scim/v2`,
  });
}
export async function POST(request: Request) {
  const s = await admin();
  if (!s)
    return NextResponse.json(
      { error: "Administrator access required." },
      { status: 403 },
    );
  const parsed = schema.safeParse(await request.json());
  if (!parsed.success)
    return NextResponse.json(
      { error: "Invalid enterprise setting." },
      { status: 400 },
    );
  const d = parsed.data,
    sql = getDatabase();
  let secretOnce: string | undefined;
  if (d.action === "domain")
    await sql`INSERT INTO organization_domains(organization_id,domain,verification_token) VALUES(${s.organizationId},${d.domain},${`qr-verification=${randomBytes(20).toString("hex")}`}) ON CONFLICT(domain) DO NOTHING`;
  if (d.action === "verify_domain") {
    const [domain] = await sql<
      Array<{ domain: string; verificationToken: string }>
    >`SELECT domain,verification_token AS "verificationToken" FROM organization_domains WHERE id=${d.domainId} AND organization_id=${s.organizationId}`;
    if (!domain)
      return NextResponse.json({ error: "Domain not found." }, { status: 404 });
    const records = await import("node:dns/promises")
      .then((x) => x.resolveTxt(domain.domain))
      .catch(() => []);
    if (!records.flat().includes(domain.verificationToken))
      return NextResponse.json(
        {
          error: `Add TXT record ${domain.verificationToken} before verification.`,
        },
        { status: 409 },
      );
    await sql`UPDATE organization_domains SET verified_at=now() WHERE id=${d.domainId}`;
  }
  if (d.action === "department") {
    const [legacy] = await sql<
      Array<{ id: string }>
    >`INSERT INTO departments(organization_id,name) VALUES(${s.organizationId},${d.name}) ON CONFLICT DO NOTHING RETURNING id`;
    if (legacy) {
      const [kind] = await sql<
        Array<{ id: string }>
      >`SELECT id FROM organization_unit_kinds WHERE organization_id=${s.organizationId} AND key='department'`;
      const unitId = await createUnit(
        { organizationId: s.organizationId, userId: s.userId },
        {
          kindId: kind.id,
          parentUnitId: null,
          name: d.name,
          description: "",
          effectiveFrom: new Date(),
        },
      );
      const [source] = await sql<
        Array<{ id: string }>
      >`SELECT source_id AS id FROM organization_units WHERE id=${unitId}`;
      await sql`INSERT INTO organization_unit_references(unit_id,source_id,external_type,external_id) VALUES(${unitId},${source.id},'legacy_department',${legacy.id}) ON CONFLICT DO NOTHING`;
    }
  }
  if (d.action === "team") {
    const [legacy] = await sql<
      Array<{ id: string }>
    >`INSERT INTO teams(organization_id,name,department_id) VALUES(${s.organizationId},${d.name},${d.departmentId}) ON CONFLICT DO NOTHING RETURNING id`;
    if (legacy) {
      const [kind] = await sql<
        Array<{ id: string }>
      >`SELECT id FROM organization_unit_kinds WHERE organization_id=${s.organizationId} AND key='team'`;
      const [parent] = d.departmentId
        ? await sql<
            Array<{ unitId: string }>
          >`SELECT unit_id AS "unitId" FROM organization_unit_references WHERE external_type='legacy_department' AND external_id=${d.departmentId}`
        : [];
      const unitId = await createUnit(
        { organizationId: s.organizationId, userId: s.userId },
        {
          kindId: kind.id,
          parentUnitId: parent?.unitId ?? null,
          name: d.name,
          description: "",
          effectiveFrom: new Date(),
        },
      );
      const [source] = await sql<
        Array<{ id: string }>
      >`SELECT source_id AS id FROM organization_units WHERE id=${unitId}`;
      await sql`INSERT INTO organization_unit_references(unit_id,source_id,external_type,external_id) VALUES(${unitId},${source.id},'legacy_team',${legacy.id}) ON CONFLICT DO NOTHING`;
    }
  }
  if (d.action === "assign_team") {
    await sql`INSERT INTO team_memberships(team_id,user_id,is_lead) SELECT ${d.teamId},${d.userId},${d.isLead} FROM teams WHERE id=${d.teamId} AND organization_id=${s.organizationId} ON CONFLICT(team_id,user_id) DO UPDATE SET is_lead=EXCLUDED.is_lead`;
    const [unit] = await sql<
      Array<{ unitId: string }>
    >`SELECT r.unit_id AS "unitId" FROM organization_unit_references r JOIN organization_units u ON u.id=r.unit_id WHERE r.external_type='legacy_team' AND r.external_id=${d.teamId} AND u.organization_id=${s.organizationId}`;
    if (unit)
      await setUnitMembership(
        { organizationId: s.organizationId, userId: s.userId },
        {
          unitId: unit.unitId,
          userId: d.userId,
          role: d.isLead ? "lead" : "member",
          isPrimary: false,
          effectiveFrom: new Date(),
        },
      );
  }
  if (d.action === "role") {
    if (d.userId === s.userId && d.role !== "owner" && s.role === "owner")
      return NextResponse.json(
        { error: "Transfer ownership before changing your own owner role." },
        { status: 409 },
      );
    await sql`UPDATE organization_memberships SET role=${d.role} WHERE organization_id=${s.organizationId} AND user_id=${d.userId}`;
  }
  if (d.action === "connection") {
    const [c] =
      await sql`INSERT INTO integration_connections(organization_id,provider,display_name,auth_type,status,config,secret_ref,connected_by,connected_at) VALUES(${s.organizationId},${d.provider},${d.displayName},${d.authType},'connected',${sql.json(asJson(d.config))},${d.secretRef},${s.userId},now()) ON CONFLICT(organization_id,provider) DO UPDATE SET display_name=EXCLUDED.display_name,auth_type=EXCLUDED.auth_type,status='connected',config=EXCLUDED.config,secret_ref=EXCLUDED.secret_ref,connected_by=EXCLUDED.connected_by,connected_at=now(),updated_at=now() RETURNING id`;
    await sql`DELETE FROM integration_subscriptions WHERE connection_id=${c.id}`;
    for (const event of d.events)
      await sql`INSERT INTO integration_subscriptions(connection_id,event_type) VALUES(${c.id},${event})`;
  }
  if (d.action === "identity_provider")
    await sql`INSERT INTO identity_provider_configs(organization_id,provider,display_name,enabled,config,secret_ref,created_by) VALUES(${s.organizationId},${d.provider},${d.displayName},${d.enabled},${sql.json(asJson(d.config))},${d.secretRef},${s.userId}) ON CONFLICT(organization_id,provider) DO UPDATE SET display_name=EXCLUDED.display_name,enabled=EXCLUDED.enabled,config=EXCLUDED.config,secret_ref=EXCLUDED.secret_ref,updated_at=now()`;
  if (d.action === "scim_token") {
    secretOnce = `scim_${randomBytes(32).toString("base64url")}`;
    await sql`INSERT INTO scim_tokens(organization_id,name,token_hash,created_by) VALUES(${s.organizationId},${d.name},${createHash("sha256").update(secretOnce).digest("hex")},${s.userId})`;
  }
  if (d.action === "deliver") await deliverIntegrationJobs();
  await sql`INSERT INTO enterprise_audit_events(organization_id,actor_user_id,event_type,provider,details) VALUES(${s.organizationId},${s.userId},${`enterprise.${d.action}`},${"provider" in d ? d.provider : null},${sql.json(asJson({ ...d, secretRef: "secretRef" in d && d.secretRef ? "configured" : undefined }))})`;
  return NextResponse.json({ ok: true, secret: secretOnce });
}
