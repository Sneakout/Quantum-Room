import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { hash } from "bcryptjs";
import { getDatabase } from "@/lib/db";
import { readCredential } from "@/lib/credential-vault";
import { enforceFieldSourcePriority,mappedDirectoryValues } from "@/lib/directory-mapping";
type Connection = {
  id: string;
  organizationId: string;
  sourceId: string;
  baseUrl: string;
  tenant: string;
  apiVersion: string;
  credentialId: string;
};
type Worker = { id: string; descriptor?: string; [key: string]: unknown };
const digest = (v: unknown) =>
    createHash("sha256").update(JSON.stringify(v)).digest("hex"),
  json = (v: unknown) => JSON.parse(JSON.stringify(v));
function safeWorkdayUrl(value: string) {
  const u = new URL(value);
  const allowed =
    u.protocol === "https:" &&
    (u.hostname.endsWith(".myworkday.com") ||
      /^api\.[a-z0-9-]+\.wcp\.workday\.com$/i.test(u.hostname));
  if (!allowed)
    throw new Error(
      "Only official HTTPS Workday tenant or API Gateway hosts are allowed.",
    );
  return u;
}
async function accessToken(c: Connection) {
  const credential = await readCredential(
      c.credentialId,
      c.organizationId,
      "workday",
    ),
    tokenUrl = safeWorkdayUrl(credential.tokenUrl);
  const body = new URLSearchParams({
    client_id: credential.clientId,
    client_secret: credential.clientSecret,
    grant_type: credential.refreshToken
      ? "refresh_token"
      : "client_credentials",
  });
  if (credential.refreshToken)
    body.set("refresh_token", credential.refreshToken);
  const r = await fetch(tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!r.ok) throw new Error(`Workday token request failed (${r.status}).`);
  const result = (await r.json()) as { access_token?: string };
  if (!result.access_token)
    throw new Error("Workday did not return an access token.");
  return result.access_token;
}
async function workers(c: Connection, token: string) {
  const base = safeWorkdayUrl(c.baseUrl),
    all: Worker[] = [];
  let offset = 0;
  for (;;) {
    base.searchParams.set("limit", "100");
    base.searchParams.set("offset", String(offset));
    const r = await fetch(base, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    });
    if (!r.ok) throw new Error(`Workday workers request failed (${r.status}).`);
    const body = (await r.json()) as { data?: Worker[]; total?: number };
    const page = body.data ?? [];
    all.push(...page);
    offset += page.length;
    if (!page.length || offset >= (body.total ?? offset)) break;
  }
  return all;
}
async function connection(id: string, organizationId: string) {
  const sql = getDatabase();
  const [c] = await sql<
    Array<Connection>
  >`SELECT id,organization_id AS "organizationId",source_id AS "sourceId",base_url AS "baseUrl",tenant,api_version AS "apiVersion",credential_id AS "credentialId" FROM hris_connections WHERE id=${id} AND organization_id=${organizationId} AND status NOT IN ('paused','disconnected')`;
  if (!c) throw new Error("Workday connection was not found.");
  return c;
}
async function applyWorker(c: Connection, w: Worker, runId: string, at: Date) {
  const sql = getDatabase(),
    mapping = await mappedDirectoryValues(c.sourceId, "worker", w),
    email = String(mapping.mapped["identity.email"] ?? "")
      .trim()
      .toLowerCase();
  if (!email || !email.includes("@"))
    throw new Error("Worker mapping did not produce identity.email.");
  const name = String(
    mapping.mapped["identity.name"] || w.descriptor || email,
  ).slice(0, 80);
  const [ref] = await sql<
    Array<{ userId: string }>
  >`SELECT user_id AS "userId" FROM organization_person_references WHERE source_id=${c.sourceId} AND external_id=${w.id}`;
  let userId = ref?.userId;
  if (!userId) {
    const [u] = await sql<
      Array<{ id: string }>
    >`SELECT id FROM users WHERE email=${email}`;
    userId = u?.id;
  }
  if (!userId) {
    const [u] = await sql<
      Array<{ id: string }>
    >`INSERT INTO users(name,email,password_hash) VALUES(${name},${email},${await hash(randomUUID(), 10)}) RETURNING id`;
    userId = u.id;
  }
  mapping.mapped=await enforceFieldSourcePriority({organizationId:c.organizationId,entityType:"person",entityId:userId,sourceId:c.sourceId,values:mapping.mapped});
  const active = mapping.mapped["employment.active"] !== false,
    profile = {
      jobTitle: String(mapping.mapped["profile.jobTitle"] ?? "") || null,
      employeeNumber:
        String(mapping.mapped["profile.employeeNumber"] ?? "") || null,
      employmentType:
        String(mapping.mapped["profile.employmentType"] ?? "") || null,
      employmentStatus: active ? "active" : "inactive",
      location: String(mapping.mapped["profile.location"] ?? "") || null,
      costCenter: String(mapping.mapped["profile.costCenter"] ?? "") || null,
      attributes: { mapped: mapping.mapped },
    };
  await sql.begin(async (tx) => {
    await tx`UPDATE users SET name=${name},updated_at=now() WHERE id=${userId}`;
    await tx`INSERT INTO organization_memberships(organization_id,user_id,role,active) VALUES(${c.organizationId},${userId},'participant',${active}) ON CONFLICT(organization_id,user_id) DO UPDATE SET active=excluded.active`;
    await tx`INSERT INTO organization_person_references(organization_id,user_id,source_id,external_id,external_principal,raw_data) VALUES(${c.organizationId},${userId},${c.sourceId},${w.id},${email},${tx.json(json(w))}) ON CONFLICT(source_id,external_id) DO UPDATE SET user_id=excluded.user_id,external_principal=excluded.external_principal,raw_data=excluded.raw_data,last_seen_at=now()`;
    await tx`UPDATE organization_employee_profiles SET effective_until=${at} WHERE organization_id=${c.organizationId} AND user_id=${userId} AND effective_until IS NULL AND effective_from<${at}`;
    await tx`INSERT INTO organization_employee_profiles(organization_id,user_id,job_title,employee_number,employment_type,employment_status,location,cost_center,attributes,effective_from,source_id) VALUES(${c.organizationId},${userId},${profile.jobTitle},${profile.employeeNumber},${profile.employmentType},${profile.employmentStatus},${profile.location},${profile.costCenter},${tx.json(json(profile.attributes))},${at},${c.sourceId})`;
    for (const [field, value] of Object.entries(mapping.mapped)) {
      await tx`UPDATE directory_field_provenance SET effective_until=${at} WHERE organization_id=${c.organizationId} AND entity_type='person' AND entity_id=${userId} AND field_path=${field} AND effective_until IS NULL`;
      await tx`INSERT INTO directory_field_provenance(organization_id,entity_type,entity_id,field_path,source_id,external_object_id,source_value_hash,effective_from,sync_run_id) VALUES(${c.organizationId},'person',${userId},${field},${c.sourceId},${w.id},${digest(value)},${at},${runId})`;
    }
  });
}
export async function runWorkdaySync(
  connectionId: string,
  organizationId: string,
  userId: string,
  mode: "preview" | "apply",
  approvedRunId?: string,
) {
  const sql = getDatabase(),
    c = await connection(connectionId, organizationId),
    at = new Date(),
    token = await accessToken(c),
    items = await workers(c, token),
    snapshotHash = digest(items);
  const existing = await sql<
      Array<{ externalId: string }>
    >`SELECT external_id AS "externalId" FROM hris_worker_snapshots WHERE connection_id=${c.id} AND active AND deleted_at IS NULL`,
    incoming = new Set(items.map((x) => x.id)),
    deactivations = existing.filter((x) => !incoming.has(x.externalId)).length,
    [policy] = await sql<
      Array<{ maxPercent: number; maxCount: number; requirePreview: boolean }>
    >`SELECT max_deactivation_percent::float AS "maxPercent",max_deactivation_count AS "maxCount",require_preview_before_hris_apply AS "requirePreview" FROM organization_data_protection_policies WHERE organization_id=${organizationId}`,
    percent = existing.length ? (deactivations / existing.length) * 100 : 0;
  if(mode==="apply"&&policy?.requirePreview&&!approvedRunId){const [preview]=await sql`SELECT id FROM hris_sync_runs WHERE connection_id=${c.id} AND mode='preview' AND status='completed' AND snapshot_hash=${snapshotHash} AND completed_at>now()-interval '24 hours' ORDER BY completed_at DESC LIMIT 1`;if(!preview)throw new Error("Preview this exact Workday snapshot before applying it.")}
  const [run] = approvedRunId
    ? await sql<
        Array<{ id: string }>
      >`UPDATE hris_sync_runs SET status='running',approved_by=${userId},approved_at=now() WHERE id=${approvedRunId} AND connection_id=${c.id} AND status='approval_required' AND snapshot_hash=${snapshotHash} RETURNING id`
    : await sql<
        Array<{ id: string }>
      >`INSERT INTO hris_sync_runs(connection_id,organization_id,mode,requested_by,snapshot_hash,deactivation_count,deactivation_percent) VALUES(${c.id},${organizationId},${mode},${userId},${snapshotHash},${deactivations},${percent}) RETURNING id`;
  if (!run)
    throw new Error(
      "Approval is invalid or the Workday snapshot changed. Preview again.",
    );
  const blocked =
    mode === "apply" &&
    !approvedRunId &&
    (deactivations > (policy?.maxCount ?? 25) ||
      percent > (policy?.maxPercent ?? 10));
  for (const w of items)
    await sql`INSERT INTO hris_worker_snapshots(connection_id,organization_id,external_id,payload,payload_hash,active,last_seen_at,deleted_at) VALUES(${c.id},${organizationId},${w.id},${sql.json(json(w))},${digest(w)},true,${at},NULL) ON CONFLICT(connection_id,external_id) DO UPDATE SET payload=excluded.payload,payload_hash=excluded.payload_hash,active=true,last_seen_at=excluded.last_seen_at,deleted_at=NULL`;
  if (blocked) {
    await sql`UPDATE hris_sync_runs SET status='approval_required',counters=${sql.json({ workers: items.length, deactivations })},completed_at=now() WHERE id=${run.id}`;
    await sql`UPDATE hris_connections SET status='approval_required' WHERE id=${c.id}`;
    await sql`INSERT INTO directory_sync_audit_events(organization_id,source_id,actor_user_id,run_id,event_type,severity,counts) VALUES(${organizationId},${c.sourceId},${userId},${run.id},'hris.mass_deactivation_blocked','critical',${sql.json({ workers: items.length, deactivations, percent })})`;
    return {
      runId: run.id,
      status: "approval_required",
      workers: items.length,
      deactivations,
      percent,
    };
  }
  if (mode === "apply") {
    for (const w of items) await applyWorker(c, w, run.id, at);
    for (const missing of existing.filter((x) => !incoming.has(x.externalId))) {
      await sql`UPDATE hris_worker_snapshots SET active=false,deleted_at=${at} WHERE connection_id=${c.id} AND external_id=${missing.externalId}`;
      await sql`UPDATE organization_memberships om SET active=false FROM organization_person_references pr WHERE pr.user_id=om.user_id AND pr.source_id=${c.sourceId} AND pr.external_id=${missing.externalId} AND om.organization_id=${organizationId}`;
    }
  }
  await sql`UPDATE hris_sync_runs SET status='completed',counters=${sql.json({ workers: items.length, deactivations })},completed_at=now() WHERE id=${run.id}`;
  await sql`UPDATE hris_connections SET status='connected',last_preview_at=CASE WHEN ${mode}='preview' THEN now() ELSE last_preview_at END,last_applied_at=CASE WHEN ${mode}='apply' THEN now() ELSE last_applied_at END,last_error=NULL,updated_at=now() WHERE id=${c.id}`;
  await sql`INSERT INTO directory_sync_audit_events(organization_id,source_id,actor_user_id,run_id,event_type,counts,details) VALUES(${organizationId},${c.sourceId},${userId},${run.id},${`hris.${mode}.completed`},${sql.json({ workers: items.length, deactivations })},${sql.json({ snapshotHash })})`;
  return {
    runId: run.id,
    status: "completed",
    workers: items.length,
    deactivations,
    percent,
  };
}
export { safeWorkdayUrl };
