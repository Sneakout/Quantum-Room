"use client";
import { FormEvent, useCallback, useEffect, useState } from "react";
type Config = {
  id: string;
  enabled: boolean;
  displayName: string | null;
  maxAttempts: number;
  timeoutSeconds: number;
  concurrencyLimit: number;
  key: string;
  name: string;
  description: string;
  purpose: string;
  version: number;
};
type Tool = {
  id: string;
  key: string;
  name: string;
  description: string;
  riskLevel: string;
  requiresApproval: boolean;
};
type Permission = { configId: string; toolId: string; allowed: boolean };
type Trigger = {
  id: string;
  configId: string;
  triggerType: string;
  eventKey: string | null;
  enabled: boolean;
  lastFiredAt: string | null;
};
type Run = {
  id: string;
  configId: string;
  agentName: string;
  triggerType: string;
  status: string;
  attempt: number;
  maxAttempts: number;
  lastError: string | null;
  createdAt: string;
  goal: string | null;
  steps: Array<{
    id: string;
    order: number;
    title: string;
    status: string;
    attempt: number;
  }>;
};
type Data = {
  configs: Config[];
  tools: Tool[];
  permissions: Permission[];
  triggers: Trigger[];
  runs: Run[];
  artifacts: Array<{id:string;runId:string;artifactType:string;title:string;authorityStatus:string;evidenceCount:number;createdAt:string}>;
  connections: Array<{provider:string;status:string}>;
};
export function AgentAdmin() {
  const [data, setData] = useState<Data | null>(null),
    [message, setMessage] = useState(""),
    [selected, setSelected] = useState(""),
    [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const r = await fetch("/api/admin/agents"),
      b = await r.json();
    if (r.ok) {
      setData(b);
      setSelected((x) => x || b.configs[0]?.id || "");
    } else setMessage(b.error);
  }, []);
  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);
  async function send(p: Record<string, unknown>) {
    setBusy(true);
    const r = await fetch("/api/admin/agents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(p),
      }),
      b = await r.json();
    setBusy(false);
    setMessage(r.ok ? "Agent runtime updated." : b.error);
    await load();
  }
  const config = data?.configs.find((x) => x.id === selected),
    permissions =
      data?.permissions.filter((x) => x.configId === selected) ?? [],
    triggers = data?.triggers.filter((x) => x.configId === selected) ?? [];
  function configure(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!config) return;
    const f = new FormData(e.currentTarget);
    void send({
      action: "config",
      configId: config.id,
      enabled: f.get("enabled") === "on",
      displayName: String(f.get("displayName") || "") || null,
      maxAttempts: Number(f.get("maxAttempts")),
      timeoutSeconds: Number(f.get("timeoutSeconds")),
      concurrencyLimit: Number(f.get("concurrencyLimit")),
    });
  }
  function manual(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!config) return;
    const f = new FormData(e.currentTarget);
    void send({
      action: "manual",
      configId: config.id,
      payload: {
        meetingId: String(f.get("meetingId") || ""),
        query: String(f.get("query") || ""),
        provider: String(f.get("provider") || ""),
      },
    });
  }
  return (
    <main className="agents-page">
      <header className="agents-hero">
        <div>
          <span>Governed agent runtime</span>
          <h1>Agents with boundaries.</h1>
          <p>
            Every agent has a purpose, explicit tools, an inspectable plan, and
            a complete execution trail.
          </p>
        </div>
        <strong>
          {data?.runs.filter((x) => x.status === "running").length ?? 0}
          <small>running now</small>
        </strong>
      </header>
      {message && <p className="enterprise-message">{message}</p>}
      <div className="agents-layout">
        <aside className="agent-picker">
          {data?.configs.map((c) => (
            <button
              className={selected === c.id ? "active" : ""}
              onClick={() => setSelected(c.id)}
              key={c.id}
            >
              <i className={c.enabled ? "enabled" : ""} />
              <div>
                <strong>{c.displayName || c.name}</strong>
                <small>
                  {c.key.replaceAll("_", " ")} · v{c.version}
                </small>
              </div>
            </button>
          ))}
        </aside>
        {config && (
          <section className="agent-control">
            <header>
              <span>Agent definition</span>
              <h2>{config.name}</h2>
              <p>{config.purpose}</p>
            </header>
            <div className="agent-control-grid">
              <form onSubmit={configure}>
                <h3>Organization configuration</h3>
                <label>
                  <input
                    type="checkbox"
                    name="enabled"
                    defaultChecked={config.enabled}
                  />{" "}
                  Enabled
                </label>
                <label>
                  Display name
                  <input
                    name="displayName"
                    defaultValue={config.displayName ?? ""}
                  />
                </label>
                <label>
                  Maximum attempts
                  <input
                    name="maxAttempts"
                    type="number"
                    min="1"
                    max="10"
                    defaultValue={config.maxAttempts}
                  />
                </label>
                <label>
                  Timeout seconds
                  <input
                    name="timeoutSeconds"
                    type="number"
                    min="5"
                    max="900"
                    defaultValue={config.timeoutSeconds}
                  />
                </label>
                <label>
                  Concurrency
                  <input
                    name="concurrencyLimit"
                    type="number"
                    min="1"
                    max="20"
                    defaultValue={config.concurrencyLimit}
                  />
                </label>
                <button disabled={busy}>Save configuration</button>
              </form>
              <div>
                <h3>Tool permissions</h3>
                {data?.tools
                  .filter((t) => permissions.some((p) => p.toolId === t.id))
                  .map((t) => {
                    const p = permissions.find((x) => x.toolId === t.id)!;
                    return (
                      <article className="agent-tool" key={t.id}>
                        <div>
                          <strong>{t.name}</strong>
                          <small>
                            {t.riskLevel}
                            {t.requiresApproval ? " · approval required" : ""}
                          </small>
                          <p>{t.description}</p>
                        </div>
                        <button
                          className={p.allowed ? "allowed" : ""}
                          onClick={() =>
                            void send({
                              action: "permission",
                              configId: config.id,
                              toolId: t.id,
                              allowed: !p.allowed,
                            })
                          }
                        >
                          {p.allowed ? "Allowed" : "Blocked"}
                        </button>
                      </article>
                    );
                  })}
              </div>
              <div>
                <h3>Triggers</h3>
                {triggers.map((t) => (
                  <article className="agent-trigger" key={t.id}>
                    <div>
                      <strong>{t.eventKey || t.triggerType}</strong>
                      <small>
                        {t.lastFiredAt
                          ? `Last fired ${new Date(t.lastFiredAt).toLocaleString()}`
                          : "Never fired"}
                      </small>
                    </div>
                    <button
                      className={t.enabled ? "allowed" : ""}
                      onClick={() =>
                        void send({
                          action: "trigger",
                          triggerId: t.id,
                          enabled: !t.enabled,
                        })
                      }
                    >
                      {t.enabled ? "On" : "Off"}
                    </button>
                  </article>
                ))}
              </div>
              <form onSubmit={manual}>
                <h3>Manual test run</h3>
                <label>
                  Meeting ID
                  <input name="meetingId" placeholder="Optional meeting UUID" />
                </label>
                <label>
                  Question
                  <input
                    name="query"
                    placeholder="Optional research question"
                  />
                </label>
                <label>
                  Provider
                  <input name="provider" placeholder="jira, linear…" />
                </label>
                <button disabled={busy || !config.enabled}>
                  Queue test run
                </button>
              </form>
            </div>
          </section>
        )}
      </div>
      <section className="agent-runs">
        <header>
          <span>Run ledger</span>
          <h2>Plans and execution steps</h2>
        </header>
        {data?.runs.map((r) => (
          <details key={r.id}>
            <summary>
              <i className={r.status} />
              <div>
                <strong>{r.agentName}</strong>
                <small>
                  {r.triggerType} · attempt {r.attempt}/{r.maxAttempts}
                </small>
              </div>
              <b>{r.status.replaceAll("_", " ")}</b>
              <time>{new Date(r.createdAt).toLocaleString()}</time>
            </summary>
            <div className="run-detail">
              <p>{r.goal || r.lastError || "Waiting to be planned"}</p>
              {data.artifacts.filter(a=>a.runId===r.id).map(a=><article className="agent-artifact" key={a.id}><b>✦</b><span>{a.title}<small>{a.artifactType.replaceAll("_"," ")} · {a.evidenceCount} sources · {a.authorityStatus}</small></span><a href={`/admin/agents/activity?runId=${r.id}`}>View evidence</a></article>)}
              {r.steps.map((s) => (
                <article key={s.id}>
                  <b>{s.order + 1}</b>
                  <span>{s.title}</span>
                  <small>
                    {s.status} · attempt {s.attempt}
                  </small>
                </article>
              ))}
              <div>
                <button
                  onClick={() =>
                    void send({
                      action: "run",
                      runId: r.id,
                      operation: "process",
                    })
                  }
                >
                  Process now
                </button>
                {["failed", "retry_wait"].includes(r.status) && (
                  <button
                    onClick={() =>
                      void send({
                        action: "run",
                        runId: r.id,
                        operation: "retry",
                      })
                    }
                  >
                    Retry
                  </button>
                )}
                {!["completed", "failed", "cancelled"].includes(r.status) && (
                  <button
                    onClick={() =>
                      void send({
                        action: "run",
                        runId: r.id,
                        operation: "cancel",
                      })
                    }
                  >
                    Cancel
                  </button>
                )}
              </div>
            </div>
          </details>
        ))}
      </section>
      <section className="initial-agents-status"><header><span>Initial agent fleet</span><h2>Governed workflows ready to activate</h2></header><div>{data?.configs.map(c=><article key={c.id}><i className={c.enabled?"enabled":""}/><div><strong>{c.name}</strong><small>{c.enabled?"Enabled":"Off by default"}{c.key==="execution_coordinator"?` · Jira ${data.connections.some(x=>x.provider==="jira"&&x.status==="connected")?"connected":"not connected"} · Linear ${data.connections.some(x=>x.provider==="linear"&&x.status==="connected")?"connected":"not connected"}`:""}</small></div></article>)}</div></section>
    </main>
  );
}
