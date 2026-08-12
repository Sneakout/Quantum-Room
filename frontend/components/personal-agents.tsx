"use client";

import { useEffect, useState } from "react";

type Item = { title?: string; details?: string; owner?: string; dueDate?: string };
type Artifact = {
  id: string;
  runId: string;
  title: string;
  artifactType: string;
  content: {
    summary?: string;
    question?: string;
    decisions?: Item[];
    actions?: Item[];
    unresolved?: Item[];
    authority?: { evaluated: number; blocked: number };
  };
  status: string;
  authorityStatus: string;
  evidenceCount: number;
  createdAt: string;
  meetingTitle?: string;
};
type AgentConfig = { id: string; name: string; key: string; description: string };
type Data = {
  configs: AgentConfig[];
  meetings: Array<{ id: string; title: string }>;
  runs: Array<{ id: string; name: string; status: string; lastError?: string; createdAt: string }>;
  artifacts: Artifact[];
};

const label = (value: string) => value.replaceAll("_", " ");
const agentMeta: Record<string, { index: string; verb: string; context: string }> = {
  meeting_preparation: { index: "01", verb: "Prepare", context: "Before a meeting" },
  meeting_closing: { index: "02", verb: "Close", context: "After a meeting" },
  action_follow_through: { index: "03", verb: "Follow through", context: "Across my commitments" },
  organizational_research: { index: "04", verb: "Research", context: "Across authorized memory" },
  execution_coordinator: { index: "05", verb: "Execute", context: "Into Jira or Linear" },
};

function OutcomeGroup({ title, items }: { title: string; items?: Item[] }) {
  if (!items?.length) return null;
  return (
    <section className="agent-outcome-group">
      <header><span>{title}</span><b>{items.length}</b></header>
      {items.slice(0, 4).map((item, index) => (
        <article key={`${item.title}-${index}`}>
          <i aria-hidden="true" />
          <div>
            <strong>{item.title || item.details || "Untitled item"}</strong>
            {item.details && item.details !== item.title && <p>{item.details}</p>}
            {(item.owner || item.dueDate) && <small>{[item.owner, item.dueDate].filter(Boolean).join(" · ")}</small>}
          </div>
        </article>
      ))}
    </section>
  );
}

export function PersonalAgents() {
  const [data, setData] = useState<Data | null>(null);
  const [meetingId, setMeetingId] = useState("");
  const [query, setQuery] = useState("");
  const [message, setMessage] = useState("");
  const [selected, setSelected] = useState("");

  async function load() {
    const response = await fetch("/api/agents");
    const next = await response.json();
    setData(next);
    setSelected((current) => current || next.artifacts?.[0]?.id || "");
  }

  useEffect(() => {
    let active = true;
    const refresh = () => fetch("/api/agents").then((response) => response.json()).then((result) => {
      if (active) {
        setData(result);
        setSelected((current) => current || result.artifacts?.[0]?.id || "");
      }
    });
    void refresh();
    const timer = setInterval(refresh, 4000);
    return () => { active = false; clearInterval(timer); };
  }, []);

  async function run(config: AgentConfig) {
    setMessage(`${agentMeta[config.key]?.verb || "Agent"} is starting…`);
    const payload = config.key === "organizational_research"
      ? { query }
      : config.key === "action_follow_through"
        ? {}
        : { meetingId, ...(config.key === "execution_coordinator" ? { provider: "jira" } : {}) };
    const response = await fetch("/api/agents", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ configId: config.id, payload }),
    });
    const body = await response.json();
    setMessage(response.ok ? "Agent started. This page will update when the result is ready." : body.error);
    await load();
  }

  if (!data) return <div className="agent-personal agent-loading"><span>✦</span><p>Preparing your authorized agents…</p></div>;

  const result = data.artifacts.find((artifact) => artifact.id === selected) || data.artifacts[0];
  const running = data.runs.filter((run) => ["queued", "running", "approval_required"].includes(run.status)).length;
  const hasOutcomes = Boolean(result?.content.decisions?.length || result?.content.actions?.length || result?.content.unresolved?.length);

  return (
    <div className="agent-personal agent-command-center agents-v2">
      <header className="agent-command-hero">
        <div>
          <p className="dashboard-date">Personal intelligence</p>
          <h1>What should we<br /><em>move forward?</em></h1>
          <p>Five governed agents. Your meetings, your authority, your evidence.</p>
        </div>
        <div className="agent-hero-signal" aria-label={`${running} agents currently active`}>
          <span className={running ? "active" : ""}><i /><i /><i /></span>
          <div><strong>{running}</strong><small>working now</small></div>
          <p>Private by default<br />Evidence attached</p>
        </div>
      </header>

      <section className="agent-context-bar" aria-label="Agent context">
        <div><span>Context</span><strong>Choose once. Use anywhere.</strong></div>
        <label>
          <span>Meeting</span>
          <select value={meetingId} onChange={(event) => setMeetingId(event.target.value)}>
            <option value="">Choose a meeting</option>
            {data.meetings.map((meeting) => <option key={meeting.id} value={meeting.id}>{meeting.title}</option>)}
          </select>
        </label>
        <label>
          <span>Question for memory</span>
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="What did we decide about…" />
        </label>
      </section>

      {message && <p className="agent-command-message"><span>✦</span>{message}</p>}

      <div className="agent-command-layout">
        <main>
          <section className="agent-launch-panel">
            <header><span>Choose a capability</span><b>{data.configs.length} available</b></header>
            <div className="agent-capability-list">
              {data.configs.map((config) => {
                const meta = agentMeta[config.key] || { index: "—", verb: "Run", context: "Authorized work" };
                const disabled = (!query && config.key === "organizational_research") || (!meetingId && !["organizational_research", "action_follow_through"].includes(config.key));
                return (
                  <article key={config.id}>
                    <span className="agent-index">{meta.index}</span>
                    <div className="agent-capability-copy">
                      <small>{meta.context}</small>
                      <h2>{config.name}</h2>
                      <p>{config.description}</p>
                    </div>
                    <button disabled={disabled} onClick={() => void run(config)}>
                      <span>{disabled ? "Add context" : meta.verb}</span><i>→</i>
                    </button>
                  </article>
                );
              })}
            </div>
          </section>

          {result && (
            <section className="agent-latest-result">
              <header>
                <div><span>Latest intelligence</span><small>{result.meetingTitle || label(result.artifactType)}</small></div>
                <time>{new Date(result.createdAt).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" })}</time>
              </header>
              <div className="agent-result-lead">
                <div>
                  <h2>{result.title}</h2>
                  <p>{result.content.summary || "The agent completed its authorized work."}</p>
                </div>
                <div className="agent-trust-seal"><span>✓</span><strong>{result.evidenceCount}</strong><small>evidence</small></div>
              </div>
              {hasOutcomes ? (
                <div className="agent-outcome-grid">
                  <OutcomeGroup title="Decisions" items={result.content.decisions} />
                  <OutcomeGroup title="Actions" items={result.content.actions} />
                  <OutcomeGroup title="Unresolved" items={result.content.unresolved} />
                </div>
              ) : <p className="agent-empty-result">No decisions, actions or unresolved items were found in the authorized context.</p>}
              <footer>
                <span><i /> {label(result.authorityStatus)} · {result.evidenceCount} authorized source{result.evidenceCount === 1 ? "" : "s"}</span>
                <details><summary>How was this governed?</summary><p>The agent used only records you can access. Authority checks: {result.content.authority?.evaluated ?? 0}; blocked items: {result.content.authority?.blocked ?? 0}. Email content, credentials and unrelated meetings were excluded.</p></details>
              </footer>
            </section>
          )}
        </main>

        <aside className="agent-command-rail">
          <section>
            <header><span>Recent results</span><b>{data.artifacts.length}</b></header>
            <div className="agent-result-list">
              {data.artifacts.length ? data.artifacts.slice(0, 6).map((artifact) => (
                <button className={artifact.id === result?.id ? "active" : ""} key={artifact.id} onClick={() => setSelected(artifact.id)}>
                  <i /><span><strong>{artifact.title}</strong><small>{artifact.meetingTitle || label(artifact.artifactType)} · {artifact.evidenceCount} evidence</small></span><b>↗</b>
                </button>
              )) : <p>Completed work will appear here.</p>}
            </div>
          </section>
          <section>
            <header><span>Activity</span><b>{data.runs.length}</b></header>
            <div className="agent-run-list">
              {data.runs.slice(0, 6).map((run) => (
                <article key={run.id}><i className={run.status} /><div><strong>{run.name}</strong><small>{new Date(run.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</small></div><b>{label(run.status)}</b>{run.lastError && <p>{run.lastError}</p>}</article>
              ))}
            </div>
          </section>
          <div className="agent-governance-note"><span>◇</span><p><strong>Nothing acts invisibly.</strong> Every run carries identity, permission, evidence and an audit trail.</p></div>
        </aside>
      </div>
    </div>
  );
}
