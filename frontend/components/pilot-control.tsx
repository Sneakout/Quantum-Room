"use client";
import { useEffect, useState } from "react";
type Data = {
  settings: {
    status: string;
    targetParticipants: number;
    targetMeetings: number;
    supportContact: string;
    incidentContact: string;
    allowSensitiveMeetings: boolean;
    recordingEnabled: boolean;
    agentMode: string;
    retentionDays: number;
  };
  readiness: Array<{ itemKey: string; completed: boolean; notes: string }>;
  metrics: {
    meetings: {
      total: number;
      completed: number;
      cancelled: number;
      joins: number;
    };
    feedback: {
      responses: number;
      meetingQuality: number;
      transcriptQuality: number;
      trust: number;
      reuseIntent: number;
    };
    corrections: { total: number; corrected: number };
    openIncidents: number;
  };
  incidents: Array<{
    id: string;
    severity: string;
    title: string;
    status: string;
    createdAt: string;
  }>;
  launchReady: boolean;
};
const labels: Record<string, string> = {
  pilot_owner_named: "Pilot owner named",
  participants_selected: "5–15 participants selected",
  consent_notice_reviewed: "Consent notice reviewed",
  retention_confirmed: "Retention period confirmed",
  support_channel_ready: "Support channel ready",
  incident_contact_ready: "Incident contact ready",
  backup_restore_verified: "Backup restore verified",
  two_person_meeting_passed: "Two-person meeting passed",
  agents_approval_only: "Agents require approval",
  non_sensitive_scope_confirmed: "Non-sensitive scope confirmed",
};
export function PilotControl({
  organizationName,
}: {
  organizationName: string;
}) {
  const [data, setData] = useState<Data | null>(null),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  async function load() {
    const r = await fetch("/api/admin/pilot");
    if (r.ok) setData(await r.json());
  }
  useEffect(() => {
    let active = true;
    fetch("/api/admin/pilot")
      .then((r) => (r.ok ? r.json() : null))
      .then((value) => {
        if (active && value) setData(value);
      });
    return () => {
      active = false;
    };
  }, []);
  async function post(body: unknown) {
    setBusy(true);
    setMessage("");
    const r = await fetch("/api/admin/pilot", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const result = await r.json();
    setMessage(r.ok ? "Saved." : (result.error ?? "Could not save."));
    setBusy(false);
    if (r.ok) await load();
  }
  if (!data)
    return <div className="pilot-loading">Preparing pilot control…</div>;
  const s = data.settings,
    m = data.metrics;
  return (
    <div className="pilot-page">
      <header className="pilot-hero">
        <div>
          <span>Controlled pilot</span>
          <h1>Prove trust before scale.</h1>
          <p>
            {organizationName} can test real meetings inside explicit safety
            boundaries.
          </p>
        </div>
        <div className={`pilot-status ${s.status}`}>
          <i />
          <strong>{s.status}</strong>
          <small>
            {data.launchReady ? "Ready to activate" : "Readiness incomplete"}
          </small>
        </div>
      </header>
      <section className="pilot-score-grid">
        <article>
          <span>Meetings</span>
          <strong>
            {m.meetings.completed}
            <small> / {s.targetMeetings}</small>
          </strong>
          <p>{m.meetings.joins} successful joins recorded</p>
        </article>
        <article>
          <span>Participant feedback</span>
          <strong>{m.feedback.responses}</strong>
          <p>{m.feedback.reuseIntent}% would use it again</p>
        </article>
        <article>
          <span>Trust score</span>
          <strong>
            {m.feedback.trust}
            <small> / 5</small>
          </strong>
          <p>Transcript {m.feedback.transcriptQuality}/5</p>
        </article>
        <article className={m.openIncidents ? "attention" : ""}>
          <span>Open incidents</span>
          <strong>{m.openIncidents}</strong>
          <p>
            {m.openIncidents
              ? "Review before expanding"
              : "No unresolved reports"}
          </p>
        </article>
      </section>
      <div className="pilot-layout">
        <section className="pilot-panel">
          <header>
            <div>
              <span>01 · Readiness gate</span>
              <h2>Before the first meeting</h2>
            </div>
            <b>
              {data.readiness.filter((x) => x.completed).length}/
              {data.readiness.length}
            </b>
          </header>
          <div className="pilot-checklist">
            {data.readiness.map((item) => (
              <label key={item.itemKey}>
                <input
                  type="checkbox"
                  checked={item.completed}
                  disabled={busy}
                  onChange={(e) =>
                    post({
                      action: "readiness",
                      itemKey: item.itemKey,
                      completed: e.target.checked,
                      notes: item.notes,
                    })
                  }
                />
                <span>
                  <strong>{labels[item.itemKey] ?? item.itemKey}</strong>
                  <small>
                    {item.completed ? "Confirmed" : "Needs confirmation"}
                  </small>
                </span>
              </label>
            ))}
          </div>
        </section>
        <section className="pilot-panel">
          <header>
            <div>
              <span>02 · Safety envelope</span>
              <h2>Pilot boundaries</h2>
            </div>
          </header>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              void post({
                action: "settings",
                status: f.get("status"),
                targetParticipants: Number(f.get("targetParticipants")),
                targetMeetings: Number(f.get("targetMeetings")),
                supportContact: f.get("supportContact"),
                incidentContact: f.get("incidentContact"),
                allowSensitiveMeetings:
                  f.get("allowSensitiveMeetings") === "on",
                recordingEnabled: f.get("recordingEnabled") === "on",
                agentMode: f.get("agentMode"),
                retentionDays: Number(f.get("retentionDays")),
              });
            }}
            className="pilot-form"
          >
            <div className="pilot-fields">
              <label>
                Status
                <select name="status" defaultValue={s.status}>
                  <option value="setup">Setup</option>
                  <option value="active" disabled={!data.launchReady}>
                    Active
                  </option>
                  <option value="paused">Paused</option>
                  <option value="completed">Completed</option>
                </select>
              </label>
              <label>
                Agent mode
                <select name="agentMode" defaultValue={s.agentMode}>
                  <option value="approval_required">
                    Human approval required
                  </option>
                  <option value="draft_only">Draft only</option>
                  <option value="policy_managed">Policy managed</option>
                </select>
              </label>
              <label>
                Target participants
                <input
                  name="targetParticipants"
                  type="number"
                  min="2"
                  max="100"
                  defaultValue={s.targetParticipants}
                />
              </label>
              <label>
                Target meetings
                <input
                  name="targetMeetings"
                  type="number"
                  min="1"
                  max="200"
                  defaultValue={s.targetMeetings}
                />
              </label>
              <label>
                Support contact
                <input
                  name="supportContact"
                  defaultValue={s.supportContact}
                  placeholder="Name, email or channel"
                />
              </label>
              <label>
                Incident contact
                <input
                  name="incidentContact"
                  defaultValue={s.incidentContact}
                  placeholder="Who can pause the pilot?"
                />
              </label>
              <label>
                Retention days
                <input
                  name="retentionDays"
                  type="number"
                  min="1"
                  max="90"
                  defaultValue={s.retentionDays}
                />
              </label>
            </div>
            <div className="pilot-toggles">
              <label>
                <input
                  name="recordingEnabled"
                  type="checkbox"
                  defaultChecked={s.recordingEnabled}
                />{" "}
                Allow recording during pilot
              </label>
              <label>
                <input
                  name="allowSensitiveMeetings"
                  type="checkbox"
                  defaultChecked={s.allowSensitiveMeetings}
                />{" "}
                Allow sensitive meetings
              </label>
            </div>
            <button disabled={busy}>
              {busy ? "Saving…" : "Save pilot controls"}
            </button>
            {message && <p>{message}</p>}
          </form>
        </section>
      </div>
      <section className="pilot-panel pilot-incidents">
        <header>
          <div>
            <span>03 · Incident log</span>
            <h2>Stop, record, learn.</h2>
          </div>
        </header>
        <form
          className="pilot-incident-form"
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            void post({
              action: "incident",
              severity: form.get("severity"),
              title: form.get("title"),
              description: form.get("description"),
              meetingId: null,
            });
            event.currentTarget.reset();
          }}
        >
          <select name="severity" aria-label="Incident severity">
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
            <option value="critical">Critical</option>
          </select>
          <input name="title" minLength={4} maxLength={200} placeholder="What happened?" required />
          <input name="description" minLength={4} maxLength={4000} placeholder="Impact and known details" required />
          <button disabled={busy}>Record incident</button>
        </form>
        {data.incidents.length ? (
          <div>
            {data.incidents.map((x) => (
              <article key={x.id}>
                <b className={x.severity}>{x.severity}</b>
                <strong>{x.title}</strong>
                <span>{new Date(x.createdAt).toLocaleString()}</span>
                <em>{x.status}</em>
                {x.status !== "resolved" ? (
                  <button
                    onClick={() =>
                      post({ action: "resolve_incident", incidentId: x.id })
                    }
                  >
                    Resolve
                  </button>
                ) : null}
              </article>
            ))}
          </div>
        ) : (
          <p className="pilot-empty">No pilot incidents recorded.</p>
        )}
      </section>
    </div>
  );
}
