"use client";
import { FormEvent, useCallback, useEffect, useState } from "react";
type C = {
  id: string;
  displayName: string;
  baseUrl: string;
  tenant: string;
  status: string;
  lastPreviewAt: string | null;
  lastAppliedAt: string | null;
  lastError: string | null;
};
type Run = {
  id: string;
  connectionId: string;
  mode: string;
  status: string;
  counters: Record<string, number>;
  deactivationCount: number;
  deactivationPercent: number;
  startedAt: string;
};
type Data = {
  configured: boolean;
  connections: C[];
  runs: Run[];
  policy: {
    maxDeactivationPercent: number;
    maxDeactivationCount: number;
    historyRetentionDays: number;
    requirePreview: boolean;
  };
  audit: Array<{ eventType: string; severity: string; createdAt: string }>;
};
export function HrisAdmin() {
  const [data, setData] = useState<Data | null>(null),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const r = await fetch("/api/admin/hris"),
      b = await r.json();
    if (r.ok) setData(b);
    else setMessage(b.error);
  }, []);
  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);
  async function send(p: Record<string, unknown>) {
    setBusy(true);
    const r = await fetch("/api/admin/hris", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(p),
      }),
      b = await r.json();
    setBusy(false);
    setMessage(
      r.ok
        ? b.status === "approval_required"
          ? "Safety limit reached. Administrator approval is required."
          : "HRIS updated."
        : b.error,
    );
    await load();
  }
  function connect(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    void send({
      action: "connect",
      displayName: f.get("displayName"),
      baseUrl: f.get("baseUrl"),
      tenant: f.get("tenant"),
      apiVersion: "v7",
      tokenUrl: f.get("tokenUrl"),
      clientId: f.get("clientId"),
      clientSecret: f.get("clientSecret"),
      refreshToken: f.get("refreshToken"),
    });
  }
  const c = data?.connections[0];
  return (
    <main className="authority-page">
      <header className="authority-hero">
        <div>
          <span>HR source of truth</span>
          <h1>Employment lifecycle, safely synchronized.</h1>
          <p>
            Workday supplies employment truth. Quantum Room preserves
            provenance, history, and human control.
          </p>
        </div>
        <strong>
          {data?.runs.length ?? 0}
          <small>audited runs</small>
        </strong>
      </header>
      {message && <p className="enterprise-message">{message}</p>}
      {!data?.configured && (
        <section className="entra-notice">
          <strong>Encryption key required</strong>
          <code>CONNECTOR_ENCRYPTION_KEY = base64-encoded 32-byte key</code>
        </section>
      )}
      {!c ? (
        <section className="entra-connect">
          <div>
            <span>Workday</span>
            <h2>Connect the workers API</h2>
            <p>
              Use an integration system user restricted to worker and
              supervisory-organization data. Credentials are encrypted before
              storage.
            </p>
          </div>
          <form onSubmit={connect}>
            <label>
              Name
              <input name="displayName" defaultValue="Workday" />
            </label>
            <label>
              Workers URL
              <input
                name="baseUrl"
                placeholder="https://tenant.myworkday.com/api/staffing/v7/tenant/workers"
              />
            </label>
            <label>
              Tenant
              <input name="tenant" />
            </label>
            <label>
              OAuth token URL
              <input name="tokenUrl" />
            </label>
            <label>
              Client ID
              <input name="clientId" />
            </label>
            <label>
              Client secret
              <input type="password" name="clientSecret" />
            </label>
            <label>
              Refresh token, when required
              <input type="password" name="refreshToken" />
            </label>
            <button disabled={busy || !data?.configured}>
              Encrypt and connect
            </button>
          </form>
        </section>
      ) : (
        <>
          <section className="entra-status">
            <div>
              <i className={c.status} />
              <span>HRIS</span>
              <strong>{c.displayName}</strong>
              <small>{c.tenant}</small>
            </div>
            <div>
              <span>Maximum automatic deactivation</span>
              <strong>{data?.policy.maxDeactivationPercent}%</strong>
              <small>or {data?.policy.maxDeactivationCount} people</small>
            </div>
            <div>
              <span>History retention</span>
              <strong>{data?.policy.historyRetentionDays}</strong>
              <small>days</small>
            </div>
            <div>
              <span>Status</span>
              <strong>{c.status}</strong>
              <small>{c.lastError || "Healthy"}</small>
            </div>
          </section>
          <div className="entra-actions">
            <button
              disabled={busy}
              onClick={() =>
                void send({
                  action: "sync",
                  connectionId: c.id,
                  mode: "preview",
                })
              }
            >
              Preview workers
            </button>
            <button
              disabled={busy}
              onClick={() =>
                void send({ action: "sync", connectionId: c.id, mode: "apply" })
              }
            >
              Apply synchronization
            </button>
          </div>
          <section className="entra-runs">
            <header>
              <div>
                <span>Employment lifecycle audit</span>
                <h2>Every synchronization is accountable</h2>
              </div>
            </header>
            {data?.runs.map((r) => (
              <article key={r.id}>
                <i className={r.status} />
                <div>
                  <strong>
                    {r.mode} · {r.status}
                  </strong>
                  <small>{new Date(r.startedAt).toLocaleString()}</small>
                </div>
                <p>
                  {Object.entries(r.counters || {})
                    .map(([k, v]) => `${v} ${k}`)
                    .join(" · ")}
                </p>
                {r.status === "approval_required" ? (
                  <button
                    disabled={busy}
                    onClick={() =>
                      void send({
                        action: "sync",
                        connectionId: c.id,
                        mode: "apply",
                        approvedRunId: r.id,
                      })
                    }
                  >
                    Approve exact snapshot
                  </button>
                ) : (
                  <b>{r.deactivationCount} deactivations</b>
                )}
              </article>
            ))}
          </section>
        </>
      )}
    </main>
  );
}
