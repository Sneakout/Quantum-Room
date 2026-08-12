import "server-only";

import { getDatabase } from "@/lib/db";
import { stableDigest } from "@/lib/security-core";

export type RateLimitResult = { allowed: boolean; limit: number; remaining: number; retryAfter: number };

export function requestClientAddress(headers: Headers) {
  return headers.get("cf-connecting-ip") || headers.get("x-real-ip") || headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
}

export async function consumeRateLimit(input: { scope: string; identifier: string; limit: number; windowSeconds: number }): Promise<RateLimitResult> {
  const secret = process.env.RATE_LIMIT_SECRET || process.env.SESSION_SECRET;
  if (!secret) throw new Error("RATE_LIMIT_SECRET or SESSION_SECRET must be configured.");
  const now = Date.now();
  const windowMs = input.windowSeconds * 1000;
  const startedAt = new Date(Math.floor(now / windowMs) * windowMs);
  const expiresAt = new Date(startedAt.getTime() + windowMs * 2);
  const keyHash = stableDigest(input.identifier, secret);
  const sql = getDatabase();
  const [row] = await sql<Array<{ requestCount: number }>>`
    INSERT INTO api_rate_limits(scope,key_hash,window_started_at,request_count,expires_at)
    VALUES(${input.scope},${keyHash},${startedAt},1,${expiresAt})
    ON CONFLICT(scope,key_hash,window_started_at)
    DO UPDATE SET request_count=api_rate_limits.request_count+1
    RETURNING request_count AS "requestCount"`;
  const remaining = Math.max(0, input.limit - row.requestCount);
  return { allowed: row.requestCount <= input.limit, limit: input.limit, remaining, retryAfter: Math.max(1, Math.ceil((startedAt.getTime() + windowMs - now) / 1000)) };
}
