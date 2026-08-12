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
  const [policies, members, units] = await Promise.all([
    sql`SELECT id,name,description,authority_type AS "authorityType",effect,subject_type AS "subjectType",subject_value AS "subjectValue",scope_type AS "scopeType",scope_id AS "scopeId",conditions,priority,active FROM organization_authority_policies WHERE organization_id=${s.organizationId} ORDER BY authority_type,priority`,
    sql`SELECT u.id,u.name,u.email FROM organization_memberships om JOIN users u ON u.id=om.user_id WHERE om.organization_id=${s.organizationId} AND om.active ORDER BY u.name`,
    sql`SELECT id,name FROM organization_units WHERE organization_id=${s.organizationId} AND status='active' ORDER BY name`,
  ]);
  return NextResponse.json({ policies, members, units });
}
const body = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("save"),
    id: z.string().uuid().nullable(),
    name: z.string().trim().min(2).max(120),
    description: z.string().trim().max(500),
    authorityType: z.enum(["decision", "action_assignment", "escalation"]),
    effect: z.enum(["allow", "deny", "require_approval"]),
    subjectType: z.enum([
      "application_role",
      "meeting_role",
      "user",
      "unit_member",
      "unit_lead",
      "manager",
    ]),
    subjectValue: z.string().trim().min(1).max(120),
    scopeType: z.enum(["organization", "unit", "meeting", "project"]),
    scopeId: z.string().uuid().nullable(),
    priority: z.number().int().min(1).max(1000),
    active: z.boolean(),
  }),
  z.object({ action: z.literal("delete"), id: z.string().uuid() }),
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
      { error: p.error.issues[0]?.message || "Invalid policy." },
      { status: 400 },
    );
  const sql = getDatabase(),
    d = p.data;
  try {
    if (d.action === "delete") {
      await sql`DELETE FROM organization_authority_policies WHERE id=${d.id} AND organization_id=${s.organizationId}`;
      return NextResponse.json({ ok: true });
    }
    if (d.id)
      await sql`UPDATE organization_authority_policies SET name=${d.name},description=${d.description},authority_type=${d.authorityType},effect=${d.effect},subject_type=${d.subjectType},subject_value=${d.subjectValue},scope_type=${d.scopeType},scope_id=${d.scopeId},priority=${d.priority},active=${d.active},updated_at=now() WHERE id=${d.id} AND organization_id=${s.organizationId}`;
    else
      await sql`INSERT INTO organization_authority_policies(organization_id,name,description,authority_type,effect,subject_type,subject_value,scope_type,scope_id,priority,active,created_by) VALUES(${s.organizationId},${d.name},${d.description},${d.authorityType},${d.effect},${d.subjectType},${d.subjectValue},${d.scopeType},${d.scopeId},${d.priority},${d.active},${s.userId})`;
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Policy update failed." },
      { status: 400 },
    );
  }
}
