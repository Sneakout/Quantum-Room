import { createHash, timingSafeEqual } from "node:crypto";

const MUTATION_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const MACHINE_PATHS = [
  "/api/scim/",
  "/api/integrations/agent-worker",
  "/api/integrations/deliver",
  "/api/integrations/entra-sync",
  "/api/integrations/google-workspace-sync",
  "/api/integrations/hris-sync",
];

export function isMutation(method: string) {
  return MUTATION_METHODS.has(method.toUpperCase());
}

export function isMachineEndpoint(pathname: string) {
  return MACHINE_PATHS.some((path) => pathname === path || pathname.startsWith(path));
}

export function isFederatedCallback(pathname: string) {
  return pathname === "/api/admin/entra/callback" || /^\/api\/auth\/sso\/[^/]+\/callback$/.test(pathname);
}

export function trustedOrigins(requestOrigin: string, configured = "") {
  const values = new Set([requestOrigin]);
  for (const value of configured.split(",")) {
    const candidate = value.trim();
    if (!candidate) continue;
    try { values.add(new URL(candidate).origin); } catch { /* ignore malformed deployment configuration */ }
  }
  return values;
}

export function originAllowed(input: {
  method: string;
  pathname: string;
  origin: string | null;
  requestOrigin: string;
  configuredOrigins?: string;
  hasSessionCookie: boolean;
}) {
  if (!isMutation(input.method) || isMachineEndpoint(input.pathname) || isFederatedCallback(input.pathname)) return true;
  if (!input.origin) return !input.hasSessionCookie;
  try {
    return trustedOrigins(input.requestOrigin, input.configuredOrigins).has(new URL(input.origin).origin);
  } catch {
    return false;
  }
}

export function normalizedRateScope(pathname: string) {
  if (pathname === "/api/session") return "authentication";
  if (pathname.startsWith("/api/guest-meetings/")) return "guest-meeting";
  if (pathname.startsWith("/api/auth/sso/")) return "federated-auth";
  if (pathname.startsWith("/api/memory/ask")) return "ai-memory";
  if (pathname.includes("/transcript/audio")) return "transcription";
  if (pathname.startsWith("/api/agents")) return "agents";
  if (pathname.startsWith("/api/admin/")) return "administration";
  return "api";
}

export function ratePolicy(scope: string, method: string) {
  if (scope === "authentication") return { limit: 10, windowSeconds: 900 };
  if (scope === "federated-auth") return { limit: 30, windowSeconds: 900 };
  if (scope === "guest-meeting") return { limit: method === "GET" ? 120 : 90, windowSeconds: 60 };
  if (scope === "ai-memory") return { limit: 20, windowSeconds: 60 };
  if (scope === "transcription") return { limit: 60, windowSeconds: 60 };
  if (scope === "agents") return { limit: 40, windowSeconds: 60 };
  if (scope === "administration") return { limit: 120, windowSeconds: 60 };
  return { limit: isMutation(method) ? 180 : 600, windowSeconds: 60 };
}

export function stableDigest(value: string, secret: string) {
  return createHash("sha256").update(secret).update("\0").update(value).digest("hex");
}

export function constantTimeSecretEqual(left: string, right: string) {
  const a = Buffer.from(left), b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function securityConfigurationErrors(environment: Record<string, string | undefined>) {
  if (environment.NODE_ENV !== "production") return [];
  const errors: string[] = [];
  for (const name of ["SESSION_SECRET", "RATE_LIMIT_SECRET", "MEETING_INVITE_SECRET", "INTEGRATION_WORKER_SECRET"] as const) {
    const value = environment[name] || "";
    if (value.length < 32 || /replace|example|rotate_required|development/i.test(value)) errors.push(`${name} must be an independent production secret of at least 32 characters.`);
  }
  if (!(environment.APP_URL || "").startsWith("https://")) errors.push("APP_URL must use HTTPS in production.");
  if ((environment.TRUSTED_ORIGINS || "").includes("*")) errors.push("TRUSTED_ORIGINS cannot contain a wildcard.");
  if ((environment.OPENAI_API_KEY || "").toUpperCase() === "ROTATE_REQUIRED") errors.push("The disclosed OpenAI credential must be replaced before production use.");
  return errors;
}
