import { NextResponse } from "next/server";
import { z } from "zod";
import { getDatabase } from "@/lib/db";
import { getSession } from "@/lib/session";
import { storeCredential } from "@/lib/credential-vault";
import { runWorkdaySync, safeWorkdayUrl } from "@/lib/workday-directory";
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
  const [connections, runs, policy, audit] = await Promise.all([
    sql`SELECT id,provider,display_name AS "displayName",base_url AS "baseUrl",tenant,api_version AS "apiVersion",status,last_preview_at AS "lastPreviewAt",last_applied_at AS "lastAppliedAt",last_error AS "lastError" FROM hris_connections WHERE organization_id=${s.organizationId} AND status<>'disconnected' ORDER BY created_at DESC`,
    sql`SELECT id,connection_id AS "connectionId",mode,status,counters,deactivation_count AS "deactivationCount",deactivation_percent::float AS "deactivationPercent",started_at AS "startedAt",completed_at AS "completedAt" FROM hris_sync_runs WHERE organization_id=${s.organizationId} ORDER BY started_at DESC LIMIT 30`,
    sql`SELECT max_deactivation_percent::float AS "maxDeactivationPercent",max_deactivation_count AS "maxDeactivationCount",directory_history_retention_days AS "historyRetentionDays",require_preview_before_hris_apply AS "requirePreview" FROM organization_data_protection_policies WHERE organization_id=${s.organizationId}`,
    sql`SELECT event_type AS "eventType",severity,counts,details,created_at AS "createdAt" FROM directory_sync_audit_events WHERE organization_id=${s.organizationId} ORDER BY created_at DESC LIMIT 50`,
  ]);
  return NextResponse.json({
    configured: Boolean(process.env.CONNECTOR_ENCRYPTION_KEY),
    connections,
    runs,
    policy: policy[0],
    audit,
  });
}
const body = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("connect"),
    displayName: z.string().min(2).max(100),
    baseUrl: z.string().url(),
    tenant: z.string().min(1).max(100),
    apiVersion: z.string().min(1).max(20),
    tokenUrl: z.string().url(),
    clientId: z.string().min(4),
    clientSecret: z.string().min(8),
    refreshToken: z.string().optional(),
  }),
  z.object({
    action: z.literal("sync"),
    connectionId: z.string().uuid(),
    mode: z.enum(["preview", "apply"]),
    approvedRunId: z.string().uuid().optional(),
  }),
  z.object({
    action: z.literal("policy"),
    maxDeactivationPercent: z.number().min(0).max(100),
    maxDeactivationCount: z.number().int().min(0),
    historyRetentionDays: z.number().int().min(30).max(3650),
    requirePreview: z.boolean(),
  }),
  z.object({
    action: z.literal("disconnect"),
    connectionId: z.string().uuid(),
  }),
]);
export async function POST(request: Request) {
  const s = await admin();
  if (!s)
    return NextResponse.json(
      { error: "Administrator access required." },
      { status: 403 },
    );
  const p = body.safeParse(await request.json());
  if (!p.success)
    return NextResponse.json(
      { error: p.error.issues[0]?.message || "Invalid HRIS request." },
      { status: 400 },
    );
  const sql = getDatabase(),
    d = p.data;
  try {
    if (d.action === "connect") {
      safeWorkdayUrl(d.baseUrl);
      safeWorkdayUrl(d.tokenUrl);
      const credentialId = await storeCredential(
        s.organizationId,
        "workday",
        {
          clientId: d.clientId,
          clientSecret: d.clientSecret,
          tokenUrl: d.tokenUrl,
          refreshToken: d.refreshToken || "",
        },
        s.userId,
      );
      return NextResponse.json(
        await sql.begin(async (tx) => {
          const [source] = await tx<
            Array<{ id: string }>
          >`INSERT INTO organization_directory_sources(organization_id,source_type,display_name,external_tenant_id,authoritative_fields) VALUES(${s.organizationId},'hris',${d.displayName},${d.tenant},ARRAY['employment','manager','structure']) ON CONFLICT(organization_id,source_type,display_name) DO UPDATE SET status='active' RETURNING id`;
          const [c] = await tx<
            Array<{ id: string }>
          >`INSERT INTO hris_connections(organization_id,source_id,provider,display_name,base_url,tenant,api_version,credential_id,created_by) VALUES(${s.organizationId},${source.id},'workday',${d.displayName},${d.baseUrl},${d.tenant},${d.apiVersion},${credentialId},${s.userId}) ON CONFLICT(organization_id,provider,tenant) DO UPDATE SET credential_id=excluded.credential_id,base_url=excluded.base_url,status='connected',updated_at=now() RETURNING id`;
          for(const domain of ["employment","manager","structure"])await tx`INSERT INTO directory_provider_priorities(organization_id,source_id,data_domain,priority,updated_by) VALUES(${s.organizationId},${source.id},${domain},5,${s.userId}) ON CONFLICT(organization_id,source_id,data_domain) DO UPDATE SET priority=excluded.priority,updated_by=excluded.updated_by,updated_at=now()`;
          for(const field of ["profile.jobTitle","profile.employeeNumber","profile.employmentType","profile.location","profile.costCenter","employment.active"])await tx`INSERT INTO directory_field_source_priorities(organization_id,field_path,source_id,priority,updated_by) VALUES(${s.organizationId},${field},${source.id},5,${s.userId}) ON CONFLICT(organization_id,field_path,source_id) DO UPDATE SET priority=excluded.priority,updated_by=excluded.updated_by,updated_at=now()`;
          return { connectionId: c.id };
        }),
      );
    }
    if (d.action === "policy") {
      await sql`UPDATE organization_data_protection_policies SET max_deactivation_percent=${d.maxDeactivationPercent},max_deactivation_count=${d.maxDeactivationCount},directory_history_retention_days=${d.historyRetentionDays},require_preview_before_hris_apply=${d.requirePreview},updated_by=${s.userId},updated_at=now() WHERE organization_id=${s.organizationId}`;
      return NextResponse.json({ ok: true });
    }
    const [owned] =
      await sql`SELECT id FROM hris_connections WHERE id=${d.connectionId} AND organization_id=${s.organizationId}`;
    if (!owned) throw new Error("HRIS connection was not found.");
    if (d.action === "sync")
      return NextResponse.json(
        await runWorkdaySync(
          d.connectionId,
          s.organizationId,
          s.userId,
          d.mode,
          d.approvedRunId,
        ),
      );
    await sql`UPDATE hris_connections SET status='disconnected',updated_at=now() WHERE id=${d.connectionId}`;
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "HRIS request failed." },
      { status: 400 },
    );
  }
}
