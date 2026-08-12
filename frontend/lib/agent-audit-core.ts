const secretPattern = /token|secret|password|authorization|cookie|credential|api.?key/i;
export function sanitizeAgentData(value: unknown, depth = 0): unknown {
  if (depth > 8) return "[truncated]";
  if (Array.isArray(value)) return value.slice(0, 100).map((x) => sanitizeAgentData(x, depth + 1));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).slice(0, 100).map(([key, val]) => [key, secretPattern.test(key) ? "[redacted]" : sanitizeAgentData(val, depth + 1)]));
  if (typeof value === "string" && value.length > 4000) return `${value.slice(0, 4000)}…`;
  return value;
}
