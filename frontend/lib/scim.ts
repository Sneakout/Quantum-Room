import "server-only";

import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { getDatabase } from "@/lib/db";

export const SCIM_TYPE = "application/scim+json";

export async function authenticateScim(request: Request) {
  const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const sql = getDatabase();
  const hash = createHash("sha256").update(token).digest("hex");
  const [record] = await sql<Array<{ id: string; organizationId: string; sourceId:string|null }>>`
    UPDATE scim_tokens SET last_used_at=now()
    WHERE token_hash=${hash} AND (expires_at IS NULL OR expires_at>now())
    RETURNING id,organization_id AS "organizationId",source_id AS "sourceId"`;
  if(record&&!record.sourceId){const [source]=await sql<Array<{id:string}>>`INSERT INTO organization_directory_sources(organization_id,source_type,display_name,authoritative_fields) VALUES(${record.organizationId},'scim','Advanced SCIM',ARRAY['identity','employment','manager']) ON CONFLICT(organization_id,source_type,display_name) DO UPDATE SET status='active' RETURNING id`;await sql`UPDATE scim_tokens SET source_id=${source.id} WHERE id=${record.id}`;record.sourceId=source.id}
  return record ?? null;
}

export function scim(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Content-Type": SCIM_TYPE } });
}

export function scimError(detail: string, status = 400) {
  return scim({ schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"], detail, status: String(status) }, status);
}
