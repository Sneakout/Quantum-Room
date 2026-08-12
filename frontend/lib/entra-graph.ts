export type EntraUser = {
  id: string; displayName?: string; mail?: string; userPrincipalName?: string;
  accountEnabled?: boolean; jobTitle?: string; department?: string;
  officeLocation?: string; employeeId?: string; employeeType?: string;
  preferredLanguage?: string; onPremisesExtensionAttributes?: Record<string, string | null>;
  "@removed"?: { reason?: string }; [key: string]: unknown;
};
export type EntraGroup = {
  id: string; displayName?: string; description?: string; mail?: string;
  mailEnabled?: boolean; securityEnabled?: boolean; groupTypes?: string[];
  resourceProvisioningOptions?: string[]; members?: Array<{ id: string; "@odata.type"?: string; "@removed"?: { reason?: string } }>;
  "members@delta"?: Array<{ id: string; "@odata.type"?: string; "@removed"?: { reason?: string } }>;
  "@removed"?: { reason?: string }; [key: string]: unknown;
};

export const ENTRA_APPLICATION_PERMISSIONS = ["User.Read.All", "Group.Read.All"] as const;
export const DEFAULT_USER_FIELDS = [
  "id", "displayName", "mail", "userPrincipalName", "accountEnabled", "jobTitle",
  "department", "officeLocation", "employeeId", "employeeType", "preferredLanguage",
  "onPremisesExtensionAttributes",
];

export function classifyEntraGroup(group: EntraGroup) {
  if (group.resourceProvisioningOptions?.includes("Team")) return "team" as const;
  if (group.groupTypes?.includes("Unified")) return "microsoft_365_group" as const;
  return "security_group" as const;
}

export function extractEntraExtensions(user: EntraUser, configured: string[]) {
  const values: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(user.onPremisesExtensionAttributes ?? {}))
    if (value !== null && value !== "") values[key] = value;
  for (const key of configured) if (user[key] !== undefined && user[key] !== null) values[key] = user[key];
  return values;
}

export function safeGraphUrl(value: string) {
  const url = new URL(value, "https://graph.microsoft.com");
  if (url.protocol !== "https:" || url.hostname !== "graph.microsoft.com")
    throw new Error("Microsoft Graph returned an unsafe continuation URL.");
  return url.toString();
}

export async function graphCollection<T>(
  firstUrl: string,
  token: string,
  fetcher: typeof fetch = fetch,
) {
  const values: T[] = [];
  let url: string | undefined = safeGraphUrl(firstUrl);
  let deltaLink: string | undefined;
  while (url) {
    const response = await fetcher(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!response.ok) {
      const body = await response.text();
      const error = new Error(`Microsoft Graph request failed (${response.status}). ${body.slice(0, 300)}`);
      Object.assign(error, { status: response.status });
      throw error;
    }
    const page = await response.json() as { value?: T[]; "@odata.nextLink"?: string; "@odata.deltaLink"?: string };
    values.push(...(page.value ?? []));
    deltaLink = page["@odata.deltaLink"] ?? deltaLink;
    url = page["@odata.nextLink"] ? safeGraphUrl(page["@odata.nextLink"]) : undefined;
  }
  return { values, deltaLink };
}

export async function getEntraAppToken(tenantId: string) {
  const clientId = process.env.MICROSOFT_ENTRA_CLIENT_ID;
  const clientSecret = process.env.MICROSOFT_ENTRA_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new Error("Microsoft Entra application credentials are not configured.");
  const response = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, scope: "https://graph.microsoft.com/.default", grant_type: "client_credentials" }),
  });
  if (!response.ok) throw new Error(`Microsoft Entra token request failed (${response.status}).`);
  const body = await response.json() as { access_token?: string };
  if (!body.access_token) throw new Error("Microsoft Entra did not return an access token.");
  return body.access_token;
}
