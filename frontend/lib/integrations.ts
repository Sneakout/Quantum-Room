import "server-only";
import {randomUUID} from "node:crypto";
import { getDatabase } from "@/lib/db";
const asJson = (value: unknown) => JSON.parse(JSON.stringify(value));
export async function enqueueOrganizationEvent(
  organizationId: string,
  eventType: string,
  idempotencyKey: string,
  payload: Record<string, unknown>,
  deliverAt?: Date,
) {
  const sql = getDatabase();
  await sql`INSERT INTO integration_delivery_jobs(organization_id,connection_id,event_type,idempotency_key,payload,next_attempt_at) SELECT ${organizationId},s.connection_id,${eventType},${idempotencyKey},${sql.json(asJson(payload))},${deliverAt ?? new Date()} FROM integration_subscriptions s JOIN integration_connections c ON c.id=s.connection_id WHERE c.organization_id=${organizationId} AND c.status='connected' AND s.enabled AND s.event_type=${eventType} ON CONFLICT(connection_id,idempotency_key) DO NOTHING`;
}
function secret(ref: string | null) {
  if (!ref) return "";
  return (
    process.env[
      `INTEGRATION_SECRET_${ref.replace(/[^A-Za-z0-9]/g, "_").toUpperCase()}`
    ] || ""
  );
}
export async function deliverIntegrationJobs(limit = 20) {
  const sql = getDatabase();
  const workerId=process.env.WORKER_ID??`${process.env.HOSTNAME??"worker"}:${randomUUID()}`;
  await sql`UPDATE integration_delivery_jobs SET status='failed',worker_id=NULL,locked_at=NULL,lease_expires_at=NULL,last_error='Worker lease expired; safely returned to queue.',next_attempt_at=now() WHERE status='processing' AND lease_expires_at<now()`;
  const jobs = await sql<
    Array<{
      id: string;
      provider: string;
      config: Record<string, unknown>;
      secretRef: string | null;
      eventType: string;
      payload: Record<string, unknown>;
      attempts: number;
    }>
  >`UPDATE integration_delivery_jobs j SET status='processing',attempts=attempts+1,worker_id=${workerId},locked_at=now(),lease_expires_at=now()+interval '2 minutes' FROM integration_connections c WHERE j.id IN(SELECT id FROM integration_delivery_jobs WHERE status IN('queued','failed') AND next_attempt_at<=now() ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT ${limit}) AND c.id=j.connection_id RETURNING j.id,c.provider,c.config,c.secret_ref AS "secretRef",j.event_type AS "eventType",j.payload,j.attempts`;
  for (const job of jobs) {
    try {
      await deliver(
        job.provider,
        job.config,
        secret(job.secretRef),
        job.eventType,
        job.payload,
      );
      await sql`UPDATE integration_delivery_jobs SET status='delivered',delivered_at=now(),last_error=NULL,worker_id=NULL,locked_at=NULL,lease_expires_at=NULL WHERE id=${job.id} AND worker_id=${workerId}`;
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Delivery failed";
      await sql`UPDATE integration_delivery_jobs SET status=CASE WHEN attempts>=8 THEN 'dead_letter' ELSE 'failed' END,last_error=${message.slice(0, 1000)},next_attempt_at=now()+make_interval(secs=>LEAST(3600,power(2,attempts)::int*30)),worker_id=NULL,locked_at=NULL,lease_expires_at=NULL WHERE id=${job.id} AND worker_id=${workerId}`;
    }
  }
  return jobs.length;
}
async function deliver(
  provider: string,
  config: Record<string, unknown>,
  token: string,
  eventType: string,
  payload: Record<string, unknown>,
) {
  const title = String(
      payload.title ||
        payload.meetingTitle ||
        payload.actionTitle ||
        "Quantum Room update",
    ),
    url = String(payload.url || "");
  if (provider === "slack" || provider === "teams") {
    const endpoint = token || String(config.webhookUrl || "");
    if (!endpoint) throw new Error("Webhook secret is unavailable.");
    const body =
      provider === "slack"
        ? { text: `${title}${url ? `\n${url}` : ""}` }
        : { text: `${title}${url ? `\n${url}` : ""}` };
    return request(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }
  if (provider === "email") {
    const endpoint = String(config.apiEndpoint || "");
    if (!endpoint || !token)
      throw new Error("Email delivery is not configured.");
    return request(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: config.from,
        to: payload.recipients,
        subject: title,
        html: `<p>${String(payload.message || title)}</p>${url ? `<p><a href="${url}">Open Quantum Room</a></p>` : ""}`,
      }),
    });
  }
  const endpoints: Record<string, string> = {
    google_calendar:
      "https://www.googleapis.com/calendar/v3/calendars/primary/events",
    outlook_calendar: "https://graph.microsoft.com/v1.0/me/events",
    jira: String(config.baseUrl || "") + "/rest/api/3/issue",
    linear: "https://api.linear.app/graphql",
    asana: "https://app.asana.com/api/1.0/tasks",
    notion: "https://api.notion.com/v1/pages",
    github: `https://api.github.com/repos/${String(config.repository || "")}/issues`,
    monday: "https://api.monday.com/v2",
  };
  const endpoint = endpoints[provider];
  if (!endpoint || !token)
    throw new Error(`${provider} credential is unavailable.`);
  const body = adapter(provider, eventType, payload, config);
  return request(endpoint, {
    method: "POST",
    headers: {
      Authorization:
        provider === "github"
          ? `Bearer ${token}`
          : token.startsWith("Bearer ")
            ? token
            : `Bearer ${token}`,
      "Content-Type": "application/json",
      "Notion-Version": "2022-06-28",
      "User-Agent": "Quantum-Room",
    },
    body: JSON.stringify(body),
  });
}
function adapter(
  provider: string,
  event: string,
  p: Record<string, unknown>,
  c: Record<string, unknown>,
) {
  if (provider === "google_calendar")
    return {
      summary: p.title,
      description: p.description,
      start: { dateTime: p.start },
      end: { dateTime: p.end },
      attendees: ((p.recipients as string[]) || []).map((email) => ({ email })),
    };
  if (provider === "outlook_calendar")
    return {
      subject: p.title,
      body: { contentType: "HTML", content: p.description },
      start: { dateTime: p.start, timeZone: "UTC" },
      end: { dateTime: p.end, timeZone: "UTC" },
      attendees: ((p.recipients as string[]) || []).map((address) => ({
        emailAddress: { address },
        type: "required",
      })),
    };
  if (provider === "github")
    return {
      title: p.actionTitle || p.title,
      body: p.details || p.description,
    };
  if (provider === "jira")
    return {
      fields: {
        project: { key: c.projectKey },
        summary: p.actionTitle || p.title,
        description: p.details || p.description,
        issuetype: { name: "Task" },
      },
    };
  if (provider === "linear")
    return {
      query:
        "mutation($input: IssueCreateInput!){issueCreate(input:$input){success issue{id url}}}",
      variables: {
        input: {
          teamId: c.teamId,
          title: p.actionTitle || p.title,
          description: p.details,
        },
      },
    };
  if (provider === "asana")
    return {
      data: {
        workspace: c.workspaceId,
        name: p.actionTitle || p.title,
        notes: p.details,
      },
    };
  if (provider === "notion")
    return {
      parent: { database_id: c.databaseId },
      properties: {
        Name: { title: [{ text: { content: p.actionTitle || p.title } }] },
      },
    };
  if (provider === "monday")
    return {
      query:
        "mutation($board:Int!,$name:String!){create_item(board_id:$board,item_name:$name){id}}",
      variables: { board: Number(c.boardId), name: p.actionTitle || p.title },
    };
  return { event, payload: p };
}
async function request(url: string, init: RequestInit) {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(20000) });
  if (!r.ok)
    throw new Error(
      `Provider returned ${r.status}: ${(await r.text()).slice(0, 300)}`,
    );
  return r;
}
