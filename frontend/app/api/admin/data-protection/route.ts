import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDatabase } from "@/lib/db";
import { getSession } from "@/lib/session";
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
  return NextResponse.json({
    requests:
      await sql`SELECT r.id,r.request_type AS "requestType",r.status,r.reason,r.requested_at AS "requestedAt",r.completed_at AS "completedAt",u.name,u.email FROM person_deletion_requests r JOIN users u ON u.id=r.user_id WHERE r.organization_id=${s.organizationId} ORDER BY r.requested_at DESC`,
    policy: (
      await sql`SELECT * FROM organization_data_protection_policies WHERE organization_id=${s.organizationId}`
    )[0],
  });
}
const body = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("request"),
    userId: z.string().uuid(),
    requestType: z.enum(["access", "delete", "anonymize"]),
    reason: z.string().max(1000),
  }),
  z.object({ action: z.literal("process"), requestId: z.string().uuid() }),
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
      { error: "Invalid privacy request." },
      { status: 400 },
    );
  const sql = getDatabase(),
    d = p.data;
  if (d.action === "request") {
    const [member] =
      await sql`SELECT 1 FROM organization_memberships WHERE organization_id=${s.organizationId} AND user_id=${d.userId}`;
    if (!member)
      return NextResponse.json(
        { error: "Person was not found." },
        { status: 404 },
      );
    const [r] =
      await sql`INSERT INTO person_deletion_requests(organization_id,user_id,request_type,requested_by,reason) VALUES(${s.organizationId},${d.userId},${d.requestType},${s.userId},${d.reason}) RETURNING id`;
    return NextResponse.json({ requestId: r.id });
  }
  const [item] = await sql<
    Array<{ id: string; userId: string; requestType: string; email: string }>
  >`SELECT r.id,r.user_id AS "userId",r.request_type AS "requestType",u.email FROM person_deletion_requests r JOIN users u ON u.id=r.user_id WHERE r.id=${d.requestId} AND r.organization_id=${s.organizationId} AND r.status='pending'`;
  if (!item)
    return NextResponse.json(
      { error: "Pending request was not found." },
      { status: 404 },
    );
  const [hold] =
    await sql`SELECT 1 FROM meeting_participants mp JOIN meeting_legal_holds h ON h.meeting_id=mp.meeting_id AND h.released_at IS NULL WHERE mp.user_id=${item.userId} LIMIT 1`;
  if (hold) {
    await sql`UPDATE person_deletion_requests SET status='blocked_legal_hold',approved_by=${s.userId},details=${sql.json({ reason: "Active meeting legal hold" })} WHERE id=${item.id}`;
    return NextResponse.json(
      { error: "Deletion is blocked by an active legal hold." },
      { status: 423 },
    );
  }
  if (item.requestType === "access") {
    await sql`UPDATE person_deletion_requests SET status='completed',approved_by=${s.userId},completed_at=now(),details=${sql.json({ exportAvailable: true })} WHERE id=${item.id}`;
    return NextResponse.json({ ok: true });
  }
  const emailHash = createHash("sha256").update(item.email).digest("hex"),
    anon = `deleted-${item.userId.slice(0, 8)}@privacy.invalid`;
  await sql.begin(async (tx) => {
    const refs = await tx<
      Array<{ sourceId: string; externalId: string }>
    >`SELECT source_id AS "sourceId",external_id AS "externalId" FROM organization_person_references WHERE organization_id=${s.organizationId} AND user_id=${item.userId}`;
    for (const ref of refs)
      await tx`INSERT INTO deleted_identity_tombstones(organization_id,source_id,external_id_hash,email_hash,expires_at) VALUES(${s.organizationId},${ref.sourceId},${createHash("sha256").update(ref.externalId).digest("hex")},${emailHash},now()+interval '7 years') ON CONFLICT DO NOTHING`;
    await tx`UPDATE users SET name='Deleted person',email=${anon},password_hash='deleted',updated_at=now() WHERE id=${item.userId}`;
    await tx`UPDATE organization_memberships SET active=false WHERE organization_id=${s.organizationId} AND user_id=${item.userId}`;
    await tx`UPDATE organization_person_references SET external_principal=NULL,raw_data='{}' WHERE organization_id=${s.organizationId} AND user_id=${item.userId}`;
    await tx`UPDATE organization_employee_profiles SET employee_number=NULL,location=NULL,timezone=NULL,cost_center=NULL,attributes='{}' WHERE organization_id=${s.organizationId} AND user_id=${item.userId}`;
    await tx`UPDATE person_deletion_requests SET status='completed',approved_by=${s.userId},completed_at=now(),details=${tx.json({ anonymized: true })} WHERE id=${item.id}`;
    await tx`INSERT INTO directory_sync_audit_events(organization_id,actor_user_id,event_type,severity,details) VALUES(${s.organizationId},${s.userId},'privacy.person_anonymized','critical',${tx.json({ requestId: item.id, userId: item.userId })})`;
  });
  return NextResponse.json({ ok: true });
}
