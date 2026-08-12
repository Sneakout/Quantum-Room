import "server-only";
import { getDatabase } from "@/lib/db";

export type MappingRule = {
  id?: string;
  sourcePath: string;
  targetPath: string;
  transform: string;
  transformConfig?: Record<string, unknown>;
  required?: boolean;
  active?: boolean;
};
const primitive = (value: unknown) =>
  value === null || ["string", "number", "boolean"].includes(typeof value);
export function getPath(input: unknown, path: string) {
  return path
    .split(".")
    .reduce<unknown>(
      (value, key) =>
        value && typeof value === "object"
          ? (value as Record<string, unknown>)[key]
          : undefined,
      input,
    );
}
export function flattenFields(
  input: unknown,
  prefix = "",
  output: Array<{ path: string; type: string; value: unknown }> = [],
) {
  if (primitive(input)) {
    if (prefix)
      output.push({
        path: prefix,
        type: input === null ? "null" : typeof input,
        value: input,
      });
    return output;
  }
  if (Array.isArray(input)) {
    output.push({ path: prefix, type: "array", value: input.slice(0, 3) });
    return output;
  }
  if (input && typeof input === "object")
    for (const [key, value] of Object.entries(input))
      flattenFields(value, prefix ? `${prefix}.${key}` : key, output);
  return output;
}
export function transformValue(
  value: unknown,
  transform: string,
  config: Record<string, unknown> = {},
) {
  if (transform === "ignore") return undefined;
  if (transform === "lowercase") return String(value ?? "").toLowerCase();
  if (transform === "uppercase") return String(value ?? "").toUpperCase();
  if (transform === "trim") return String(value ?? "").trim();
  if (transform === "boolean")
    return [true, "true", "yes", "1", 1].includes(value as never);
  if (transform === "first") return Array.isArray(value) ? value[0] : value;
  if (transform === "join")
    return Array.isArray(value)
      ? value.join(String(config.separator ?? ", "))
      : value;
  if (transform === "template")
    return String(config.template ?? "{value}").replaceAll(
      "{value}",
      String(value ?? ""),
    );
  return value;
}
export function applyMappingRules(payload: unknown, rules: MappingRule[]) {
  const mapped: Record<string, unknown> = {},
    errors: string[] = [];
  for (const rule of rules.filter((x) => x.active !== false)) {
    const raw = getPath(payload, rule.sourcePath);
    if ((raw === undefined || raw === null || raw === "") && rule.required) {
      errors.push(`${rule.sourcePath} is required`);
      continue;
    }
    if (raw === undefined) continue;
    const value = transformValue(raw, rule.transform, rule.transformConfig);
    if (value !== undefined) mapped[rule.targetPath] = value;
  }
  return { mapped, errors };
}
export async function mappedDirectoryValues(
  sourceId: string,
  objectType: string,
  payload: unknown,
) {
  const sql = getDatabase();
  const rows = await sql<
    Array<{
      sourcePath: string;
      targetPath: string;
      transform: string;
      transformConfig: Record<string, unknown>;
      required: boolean;
      active: boolean;
    }>
  >`SELECT source_path AS "sourcePath",target_path AS "targetPath",transform,transform_config AS "transformConfig",required,active FROM directory_mapping_rules WHERE source_id=${sourceId} AND object_type=${objectType} AND active ORDER BY created_at`;
  return applyMappingRules(payload, rows);
}
export async function recordDirectoryFieldProvenance(input: {
  organizationId: string;
  entityType: string;
  entityId: string;
  sourceId: string;
  externalObjectId: string;
  values: Record<string, unknown>;
  effectiveAt: Date;
  syncRunId?: string;
}) {
  const sql = getDatabase();
  for (const [field, value] of Object.entries(input.values)) {
    const hash = (await import("node:crypto"))
      .createHash("sha256")
      .update(JSON.stringify(value))
      .digest("hex");
    await sql.begin(async (tx) => {
      await tx`UPDATE directory_field_provenance SET effective_until=${input.effectiveAt} WHERE organization_id=${input.organizationId} AND entity_type=${input.entityType} AND entity_id=${input.entityId} AND field_path=${field} AND effective_until IS NULL`;
      await tx`INSERT INTO directory_field_provenance(organization_id,entity_type,entity_id,field_path,source_id,external_object_id,source_value_hash,effective_from,sync_run_id) VALUES(${input.organizationId},${input.entityType},${input.entityId},${field},${input.sourceId},${input.externalObjectId},${hash},${input.effectiveAt},${input.syncRunId ?? null})`;
    });
  }
}

export async function enforceFieldSourcePriority(input:{organizationId:string;entityType:string;entityId:string;sourceId:string;values:Record<string,unknown>}){const sql=getDatabase(),accepted:Record<string,unknown>={};for(const [field,value] of Object.entries(input.values)){const [current]=await sql<Array<{sourceId:string;currentPriority:number|null;incomingPriority:number|null}>>`SELECT p.source_id AS "sourceId",cp.priority AS "currentPriority",ip.priority AS "incomingPriority" FROM directory_field_provenance p LEFT JOIN directory_field_source_priorities cp ON cp.organization_id=p.organization_id AND cp.field_path=p.field_path AND cp.source_id=p.source_id LEFT JOIN directory_field_source_priorities ip ON ip.organization_id=p.organization_id AND ip.field_path=p.field_path AND ip.source_id=${input.sourceId} WHERE p.organization_id=${input.organizationId} AND p.entity_type=${input.entityType} AND p.entity_id=${input.entityId} AND p.field_path=${field} AND p.effective_until IS NULL`;if(!current||current.sourceId===input.sourceId||(current.incomingPriority??100)<=(current.currentPriority??100))accepted[field]=value}return accepted}

export async function discoverDirectoryFields(
  organizationId: string,
  sourceId: string,
) {
  const sql = getDatabase();
  const [source] = await sql<
    Array<{ sourceType: string }>
  >`SELECT source_type AS "sourceType" FROM organization_directory_sources WHERE id=${sourceId} AND organization_id=${organizationId}`;
  if (!source) throw new Error("Directory source was not found.");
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
      "Field discovery is available after a Microsoft or Google directory import.",
    );
  const objects = await sql.unsafe<
    Array<{ objectType: string; payload: unknown }>
  >(
    table === "hris_worker_snapshots"
      ? `SELECT 'worker' AS "objectType",payload FROM ${table} WHERE organization_id=$1 AND deleted_at IS NULL ORDER BY last_seen_at DESC LIMIT 500`
      : `SELECT object_type AS "objectType",payload FROM ${table} WHERE organization_id=$1 AND deleted_at IS NULL ORDER BY last_seen_at DESC LIMIT 500`,
    [organizationId],
  );
  const aggregate = new Map<
    string,
    {
      objectType: string;
      path: string;
      type: string;
      values: unknown[];
      count: number;
    }
  >();
  for (const object of objects)
    for (const field of flattenFields(object.payload)) {
      const key = `${object.objectType}:${field.path}`,
        item = aggregate.get(key) ?? {
          objectType: object.objectType,
          path: field.path,
          type: field.type,
          values: [],
          count: 0,
        };
      item.count++;
      if (
        item.values.length < 3 &&
        !item.values.some(
          (x) => JSON.stringify(x) === JSON.stringify(field.value),
        )
      )
        item.values.push(field.value);
      aggregate.set(key, item);
    }
  await sql.begin(async (tx) => {
    for (const field of aggregate.values())
      await tx`INSERT INTO directory_discovered_fields(organization_id,source_id,object_type,field_path,value_type,sample_values,occurrence_count,last_seen_at) VALUES(${organizationId},${sourceId},${field.objectType},${field.path},${field.type},${tx.json(JSON.parse(JSON.stringify(field.values)))},${field.count},now()) ON CONFLICT(source_id,object_type,field_path) DO UPDATE SET value_type=excluded.value_type,sample_values=excluded.sample_values,occurrence_count=excluded.occurrence_count,last_seen_at=now()`;
  });
  return aggregate.size;
}

export async function detectDirectoryConflicts(organizationId: string) {
  const sql = getDatabase();
  const people = await sql<
    Array<{
      email: string;
      sourceId: string;
      sourceName: string;
      jobTitle: string | null;
      location: string | null;
      employmentType: string | null;
    }>
  >`SELECT lower(u.email) AS email,p.source_id AS "sourceId",s.display_name AS "sourceName",p.job_title AS "jobTitle",p.location,p.employment_type AS "employmentType" FROM (SELECT DISTINCT ON(organization_id,user_id,source_id) * FROM organization_employee_profiles WHERE organization_id=${organizationId} AND source_id IS NOT NULL ORDER BY organization_id,user_id,source_id,effective_from DESC) p JOIN users u ON u.id=p.user_id JOIN organization_directory_sources s ON s.id=p.source_id`;
  let found = 0;
  const grouped = new Map<string, Array<(typeof people)[number]>>();
  for (const row of people)
    grouped.set(row.email, [...(grouped.get(row.email) ?? []), row]);
  for (const [email, rows] of grouped)
    for (const field of ["jobTitle", "location", "employmentType"] as const) {
      const candidates = rows
        .filter((x) => x[field] !== null)
        .map((x) => ({
          sourceId: x.sourceId,
          sourceName: x.sourceName,
          value: x[field],
        }));
      if (new Set(candidates.map((x) => JSON.stringify(x.value))).size > 1) {
        found++;
        await sql`INSERT INTO directory_mapping_conflicts(organization_id,entity_type,entity_key,field_path,candidates,last_seen_at,status) VALUES(${organizationId},'person',${email},${`profile.${field}`},${sql.json(JSON.parse(JSON.stringify(candidates)))},now(),'open') ON CONFLICT(organization_id,entity_type,entity_key,field_path) DO UPDATE SET candidates=excluded.candidates,last_seen_at=now(),status=CASE WHEN directory_mapping_conflicts.candidates=excluded.candidates THEN directory_mapping_conflicts.status ELSE 'open' END`;
      }
    }
  return found;
}
