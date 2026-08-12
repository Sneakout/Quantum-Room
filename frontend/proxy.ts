import { NextRequest, NextResponse } from "next/server";
import { consumeRateLimit, requestClientAddress } from "@/lib/rate-limit";
import { normalizedRateScope, originAllowed, ratePolicy, securityConfigurationErrors } from "@/lib/security-core";

const SESSION_COOKIE = "quantum-room-session";

export async function proxy(request: NextRequest) {
  const requestId = request.headers.get("x-request-id") || crypto.randomUUID();
  const configurationErrors = securityConfigurationErrors(process.env);
  if (configurationErrors.length) {
    console.error("Production security configuration rejected", { requestId, errors: configurationErrors });
    return NextResponse.json({ error: "The service security configuration is incomplete." }, { status: 503, headers: { "x-request-id": requestId } });
  }
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-request-id", requestId);

  if (!originAllowed({
    method: request.method,
    pathname: request.nextUrl.pathname,
    origin: request.headers.get("origin"),
    requestOrigin: request.nextUrl.origin,
    configuredOrigins: [process.env.APP_URL, process.env.TRUSTED_ORIGINS].filter(Boolean).join(","),
    hasSessionCookie: request.cookies.has(SESSION_COOKIE),
  })) {
    return NextResponse.json({ error: "This request did not originate from a trusted Quantum Room address." }, { status: 403, headers: { "x-request-id": requestId } });
  }

  try {
    const scope = normalizedRateScope(request.nextUrl.pathname);
    const policy = ratePolicy(scope, request.method);
    const result = await consumeRateLimit({ scope, identifier: requestClientAddress(request.headers), ...policy });
    const headers = { "x-request-id": requestId, "x-ratelimit-limit": String(result.limit), "x-ratelimit-remaining": String(result.remaining) };
    if (!result.allowed) return NextResponse.json({ error: "Too many requests. Please wait and try again." }, { status: 429, headers: { ...headers, "retry-after": String(result.retryAfter) } });
    const response = NextResponse.next({ request: { headers: requestHeaders } });
    for (const [key, value] of Object.entries(headers)) response.headers.set(key, value);
    return response;
  } catch (error) {
    console.error("Security boundary failed", { requestId, error: error instanceof Error ? error.message : "unknown" });
    return NextResponse.json({ error: "The security boundary is temporarily unavailable." }, { status: 503, headers: { "x-request-id": requestId } });
  }
}

export const config = { matcher: ["/api/:path*"] };
