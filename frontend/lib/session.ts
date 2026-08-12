import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { getDatabase } from "@/lib/db";

const COOKIE_NAME = "quantum-room-session";
const SESSION_DURATION_MS = 7 * 24 * 60 * 60 * 1000;

export type AppSession = {
  sessionId: string;
  userId: string;
  displayName: string;
  email: string;
  organizationId: string;
  organizationName: string;
  role: "owner" | "admin" | "department_admin" | "host" | "participant";
};

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function createSession(userId: string): Promise<void> {
  const sql = getDatabase();
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DURATION_MS);

  await sql`
    INSERT INTO sessions (user_id, token_hash, expires_at)
    VALUES (${userId}, ${hashToken(token)}, ${expiresAt})
  `;

  const cookieStore = await cookies();
  cookieStore.set(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });
}

export async function getSession(): Promise<AppSession | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(COOKIE_NAME)?.value;
  if (!token) {
    return null;
  }

  const sql = getDatabase();
  const rows = await sql<AppSession[]>`
    SELECT
      s.id AS "sessionId",
      u.id AS "userId",
      u.name AS "displayName",
      u.email,
      om.organization_id AS "organizationId",
      o.name AS "organizationName",
      om.role::text AS role
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    JOIN organization_memberships om ON om.user_id = u.id
    JOIN organizations o ON o.id = om.organization_id
    WHERE s.token_hash = ${hashToken(token)}
      AND s.expires_at > now()
      AND om.active = true
    ORDER BY om.created_at ASC
    LIMIT 1
  `;

  return rows[0] ?? null;
}

export async function deleteSession(): Promise<void> {
  const cookieStore = await cookies();
  const token = cookieStore.get(COOKIE_NAME)?.value;

  if (token && process.env.DATABASE_URL) {
    const sql = getDatabase();
    await sql`DELETE FROM sessions WHERE token_hash = ${hashToken(token)}`;
  }

  cookieStore.delete(COOKIE_NAME);
}
