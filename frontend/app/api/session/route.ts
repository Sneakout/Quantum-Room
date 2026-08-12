import { compare, hash } from "bcryptjs";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDatabase } from "@/lib/db";
import { createSession, deleteSession } from "@/lib/session";
import { consumeRateLimit } from "@/lib/rate-limit";
import { stableDigest } from "@/lib/security-core";

const loginSchema = z.object({
  mode: z.literal("login"),
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(10).max(128),
});

const registerSchema = z.object({
  mode: z.literal("register"),
  displayName: z.string().trim().min(2).max(80),
  organizationName: z.string().trim().min(2).max(120),
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(10).max(128),
});

const requestSchema = z.discriminatedUnion("mode", [loginSchema, registerSchema]);

function makeSlug(name: string): string {
  const base = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 45);
  return `${base || "organization"}-${crypto.randomUUID().slice(0, 8)}`;
}

export async function POST(request: Request) {
  const parsed = requestSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Check the details and use a password of at least 10 characters." },
      { status: 400 },
    );
  }

  const identitySecret = process.env.RATE_LIMIT_SECRET || process.env.SESSION_SECRET;
  if (!identitySecret) return NextResponse.json({ error: "Authentication security is not configured." }, { status: 503 });
  const identityLimit = await consumeRateLimit({ scope: "authentication-identity", identifier: stableDigest(parsed.data.email, identitySecret), limit: 8, windowSeconds: 900 });
  if (!identityLimit.allowed) return NextResponse.json({ error: "Too many attempts for this account. Wait before trying again." }, { status: 429, headers: { "Retry-After": String(identityLimit.retryAfter) } });

  const sql = getDatabase();

  if (parsed.data.mode === "login") {
    const users = await sql<{ id: string; passwordHash: string }[]>`
      SELECT id, password_hash AS "passwordHash"
      FROM users WHERE email = ${parsed.data.email} LIMIT 1
    `;
    const user = users[0];
    const valid = user && (await compare(parsed.data.password, user.passwordHash));

    if (!valid) {
      return NextResponse.json(
        { error: "Email or password is incorrect." },
        { status: 401 },
      );
    }

    await createSession(user.id);
    return NextResponse.json({ ok: true });
  }

  const existing = await sql`SELECT id FROM users WHERE email = ${parsed.data.email}`;
  if (existing.length > 0) {
    return NextResponse.json(
      { error: "An account already exists for this email." },
      { status: 409 },
    );
  }

  const registration = parsed.data;
  const passwordHash = await hash(registration.password, 12);
  const userId = await sql.begin(async (transaction) => {
    const users = await transaction<{ id: string }[]>`
      INSERT INTO users (name, email, password_hash)
      VALUES (${registration.displayName}, ${registration.email}, ${passwordHash})
      RETURNING id
    `;
    const organizations = await transaction<{ id: string }[]>`
      INSERT INTO organizations (name, slug)
      VALUES (${registration.organizationName}, ${makeSlug(registration.organizationName)})
      RETURNING id
    `;
    await transaction`
      INSERT INTO organization_memberships (organization_id, user_id, role)
      VALUES (${organizations[0].id}, ${users[0].id}, 'owner')
    `;
    return users[0].id;
  });

  await createSession(userId);
  return NextResponse.json({ ok: true }, { status: 201 });
}

export async function DELETE() {
  await deleteSession();
  return NextResponse.json({ ok: true });
}
