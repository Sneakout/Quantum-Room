import { hash } from "bcryptjs";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDatabase } from "@/lib/db";
import { getSession } from "@/lib/session";
import { canAdministerOrganization, canViewPrivateDirectory } from "@/lib/access-control";

const memberSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().toLowerCase().email().max(254),
  temporaryPassword: z.string().min(10).max(128),
  role: z.enum(["host", "participant"]),
});

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const sql = getDatabase();
  const privateDirectory = canViewPrivateDirectory(session.role);
  const members = await sql`
    SELECT u.id, u.name,
      CASE WHEN ${privateDirectory} THEN u.email ELSE NULL END AS email,
      CASE WHEN ${privateDirectory} THEN om.role::text ELSE NULL END AS role,
      om.created_at AS "createdAt"
    FROM organization_memberships om
    JOIN users u ON u.id = om.user_id
    WHERE om.organization_id = ${session.organizationId}
    ORDER BY u.name
  `;
  return NextResponse.json({ members });
}

export async function POST(request: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  if (!canAdministerOrganization(session.role)) {
    return NextResponse.json({ error: "Only administrators can add members." }, { status: 403 });
  }
  const parsed = memberSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Check the member details." }, { status: 400 });
  }

  const sql = getDatabase();
  const existing = await sql`SELECT id FROM users WHERE email = ${parsed.data.email}`;
  if (existing.length > 0) {
    return NextResponse.json({ error: "That email already has an account." }, { status: 409 });
  }
  const passwordHash = await hash(parsed.data.temporaryPassword, 12);
  await sql.begin(async (transaction) => {
    const users = await transaction<{ id: string }[]>`
      INSERT INTO users (name, email, password_hash)
      VALUES (${parsed.data.name}, ${parsed.data.email}, ${passwordHash})
      RETURNING id
    `;
    await transaction`
      INSERT INTO organization_memberships (organization_id, user_id, role)
      VALUES (${session.organizationId}, ${users[0].id}, ${parsed.data.role})
    `;
  });
  return NextResponse.json({ ok: true }, { status: 201 });
}
