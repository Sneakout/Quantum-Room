import { NextResponse } from "next/server";
import { z } from "zod";
import { getDatabase } from "@/lib/db";
import { getSession } from "@/lib/session";
import {
  applyMappingRules,
  detectDirectoryConflicts,
  discoverDirectoryFields,
} from "@/lib/directory-mapping";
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
  const [sources, fields, rules, priorities, conflicts] = await Promise.all([
    sql`SELECT id,source_type AS "sourceType",display_name AS "displayName",status,last_synced_at AS "lastSyncedAt" FROM organization_directory_sources WHERE organization_id=${s.organizationId} ORDER BY display_name`,
    sql`SELECT id,source_id AS "sourceId",object_type AS "objectType",field_path AS "fieldPath",value_type AS "valueType",sample_values AS "sampleValues",occurrence_count AS "occurrenceCount" FROM directory_discovered_fields WHERE organization_id=${s.organizationId} ORDER BY object_type,field_path`,
    sql`SELECT id,source_id AS "sourceId",object_type AS "objectType",source_path AS "sourcePath",target_path AS "targetPath",transform,transform_config AS "transformConfig",required,active FROM directory_mapping_rules WHERE organization_id=${s.organizationId} ORDER BY source_path`,
    sql`SELECT source_id AS "sourceId",data_domain AS "dataDomain",priority FROM directory_provider_priorities WHERE organization_id=${s.organizationId} ORDER BY data_domain,priority`,
    sql`SELECT id,entity_type AS "entityType",entity_key AS "entityKey",field_path AS "fieldPath",candidates,status,resolution_type AS "resolutionType",resolved_source_id AS "resolvedSourceId",resolved_value AS "resolvedValue",last_seen_at AS "lastSeenAt" FROM directory_mapping_conflicts WHERE organization_id=${s.organizationId} ORDER BY status,last_seen_at DESC LIMIT 200`,
  ]);
  return NextResponse.json({ sources, fields, rules, priorities, conflicts });
}
const target = z.enum([
  "identity.name",
  "identity.email",
  "profile.jobTitle",
  "profile.employeeNumber",
  "profile.employmentType",
  "profile.location",
  "profile.costCenter",
  "employment.active",
  "unit.name",
  "unit.description",
]);
const body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("discover"), sourceId: z.string().uuid() }),
  z.object({
    action: z.literal("preview"),
    sourceId: z.string().uuid(),
    objectType: z.string().min(1).max(50),
  }),
  z.object({
    action: z.literal("rule.save"),
    id: z.string().uuid().nullable(),
    sourceId: z.string().uuid(),
    objectType: z.string().min(1).max(50),
    sourcePath: z.string().min(1).max(200),
    targetPath: target,
    transform: z.enum([
      "copy",
      "lowercase",
      "uppercase",
      "trim",
      "boolean",
      "first",
      "join",
      "template",
      "ignore",
    ]),
    transformConfig: z.record(z.string(), z.unknown()),
    required: z.boolean(),
    active: z.boolean(),
  }),
  z.object({ action: z.literal("rule.delete"), id: z.string().uuid() }),
  z.object({
    action: z.literal("priority.set"),
    dataDomain: z.enum([
      "identity",
      "employment",
      "structure",
      "membership",
      "manager",
      "custom",
    ]),
    sourceIds: z.array(z.string().uuid()).min(1).max(20),
  }),
  z.object({ action: z.literal("conflicts.detect") }),
  z.object({
    action: z.literal("conflict.resolve"),
    id: z.string().uuid(),
    resolutionType: z.enum([
      "provider_priority",
      "selected_source",
      "manual_value",
      "ignored",
    ]),
    sourceId: z.string().uuid().nullable(),
    value: z.unknown().optional(),
  }),
]);
export async function POST(request: Request) {
  const s = await admin();
  if (!s)
    return NextResponse.json(
      { error: "Administrator access required." },
      { status: 403 },
    );
  const parsed = body.safeParse(await request.json());
  if (!parsed.success)
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid mapping request." },
      { status: 400 },
    );
  const sql = getDatabase(),
    d = parsed.data;
  try {
    if ("sourceId" in d) {
      const [source] =
        await sql`SELECT id FROM organization_directory_sources WHERE id=${d.sourceId} AND organization_id=${s.organizationId}`;
      if (!source) throw new Error("Directory source was not found.");
    }
    if (d.action === "discover")
      return NextResponse.json({
        count: await discoverDirectoryFields(s.organizationId, d.sourceId),
      });
    if (d.action === "preview") {
      const [source] = await sql<
        Array<{ sourceType: string }>
      >`SELECT source_type AS "sourceType" FROM organization_directory_sources WHERE id=${d.sourceId}`;
      const table =
        source.sourceType === "microsoft_entra"
          ? "entra_directory_objects"
          : source.sourceType === "google_workspace"
            ? "google_workspace_objects"
            : source.sourceType === "hris"
              ? "hris_worker_snapshots"
              : null;
      if (!table)
        throw new Error(
          "Preview requires a Microsoft or Google source snapshot.",
        );
      const objects = await sql.unsafe<
        Array<{ externalId: string; displayName: string; payload: unknown }>
      >(
        table === "hris_worker_snapshots"
          ? `SELECT external_id AS "externalId",COALESCE(payload->>'descriptor',external_id) AS "displayName",payload FROM ${table} WHERE organization_id=$1 AND deleted_at IS NULL ORDER BY last_seen_at DESC LIMIT 20`
          : `SELECT external_id AS "externalId",display_name AS "displayName",payload FROM ${table} WHERE organization_id=$1 AND object_type=$2 AND deleted_at IS NULL ORDER BY last_seen_at DESC LIMIT 20`,
        table === "hris_worker_snapshots"
          ? [s.organizationId]
          : [s.organizationId, d.objectType],
      );
      const rules = await sql<
        Array<{
          sourcePath: string;
          targetPath: string;
          transform: string;
          transformConfig: Record<string, unknown>;
          required: boolean;
          active: boolean;
        }>
      >`SELECT source_path AS "sourcePath",target_path AS "targetPath",transform,transform_config AS "transformConfig",required,active FROM directory_mapping_rules WHERE source_id=${d.sourceId} AND object_type=${d.objectType}`;
      return NextResponse.json({
        rows: objects.map((x) => ({
          ...x,
          ...applyMappingRules(x.payload, rules),
        })),
      });
    }
    if (d.action === "rule.save") {
      if (d.id)
        await sql`UPDATE directory_mapping_rules SET source_path=${d.sourcePath},target_path=${d.targetPath},transform=${d.transform},transform_config=${sql.json(JSON.parse(JSON.stringify(d.transformConfig)))},required=${d.required},active=${d.active},updated_at=now() WHERE id=${d.id} AND organization_id=${s.organizationId}`;
      else
        await sql`INSERT INTO directory_mapping_rules(organization_id,source_id,object_type,source_path,target_path,transform,transform_config,required,active,created_by) VALUES(${s.organizationId},${d.sourceId},${d.objectType},${d.sourcePath},${d.targetPath},${d.transform},${sql.json(JSON.parse(JSON.stringify(d.transformConfig)))},${d.required},${d.active},${s.userId})`;
      return NextResponse.json({ ok: true });
    }
    if (d.action === "rule.delete") {
      await sql`DELETE FROM directory_mapping_rules WHERE id=${d.id} AND organization_id=${s.organizationId}`;
      return NextResponse.json({ ok: true });
    }
    if (d.action === "priority.set") {
      const valid =
        await sql`SELECT id FROM organization_directory_sources WHERE organization_id=${s.organizationId} AND id=ANY(${d.sourceIds}::uuid[])`;
      if (valid.length !== d.sourceIds.length)
        throw new Error("Priority list contains an unknown source.");
      await sql.begin(async (tx) => {
        await tx`DELETE FROM directory_provider_priorities WHERE organization_id=${s.organizationId} AND data_domain=${d.dataDomain}`;
        for (let i = 0; i < d.sourceIds.length; i++)
          await tx`INSERT INTO directory_provider_priorities(organization_id,source_id,data_domain,priority,updated_by) VALUES(${s.organizationId},${d.sourceIds[i]},${d.dataDomain},${10 + i},${s.userId})`;
      });
      return NextResponse.json({ ok: true });
    }
    if (d.action === "conflicts.detect")
      return NextResponse.json({
        count: await detectDirectoryConflicts(s.organizationId),
      });
    const [conflict] = await sql<
      Array<{ candidates: Array<{ sourceId: string; value: unknown }> }>
    >`SELECT candidates FROM directory_mapping_conflicts WHERE id=${d.id} AND organization_id=${s.organizationId}`;
    if (!conflict) throw new Error("Conflict was not found.");
    let sourceId = d.sourceId,
      value = d.value;
    if (d.resolutionType === "provider_priority") {
      const ranked = await sql<
        Array<{ sourceId: string }>
      >`SELECT p.source_id AS "sourceId" FROM directory_provider_priorities p WHERE p.organization_id=${s.organizationId} AND p.data_domain=CASE WHEN (SELECT field_path FROM directory_mapping_conflicts WHERE id=${d.id}) LIKE 'profile.%' THEN 'employment' ELSE 'identity' END ORDER BY priority`;
      sourceId =
        ranked.find((x) =>
          conflict.candidates.some((c) => c.sourceId === x.sourceId),
        )?.sourceId ?? null;
      value = conflict.candidates.find((c) => c.sourceId === sourceId)?.value;
    }
    if (d.resolutionType === "selected_source")
      value = conflict.candidates.find((c) => c.sourceId === sourceId)?.value;
    if (d.resolutionType === "ignored") {
      sourceId = null;
      value = undefined;
    }
    await sql`UPDATE directory_mapping_conflicts SET status=${d.resolutionType === "ignored" ? "ignored" : "resolved"},resolution_type=${d.resolutionType},resolved_source_id=${sourceId},resolved_value=${value === undefined ? null : sql.json(JSON.parse(JSON.stringify(value)))},resolved_by=${s.userId},resolved_at=now() WHERE id=${d.id}`;
    return NextResponse.json({ ok: true, resolvedValue: value });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Mapping request failed.",
      },
      { status: 400 },
    );
  }
}
