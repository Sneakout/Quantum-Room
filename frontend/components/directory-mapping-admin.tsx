"use client";
import { FormEvent, useCallback, useEffect, useState } from "react";
type Source = {
  id: string;
  sourceType: string;
  displayName: string;
  status: string;
  lastSyncedAt: string | null;
};
type Field = {
  id: string;
  sourceId: string;
  objectType: string;
  fieldPath: string;
  valueType: string;
  sampleValues: unknown[];
  occurrenceCount: number;
};
type Rule = {
  id: string;
  sourceId: string;
  objectType: string;
  sourcePath: string;
  targetPath: string;
  transform: string;
  required: boolean;
  active: boolean;
};
type Priority = { sourceId: string; dataDomain: string; priority: number };
type Conflict = {
  id: string;
  entityType: string;
  entityKey: string;
  fieldPath: string;
  candidates: Array<{ sourceId: string; sourceName: string; value: unknown }>;
  status: string;
  resolvedValue: unknown;
};
type Data = {
  sources: Source[];
  fields: Field[];
  rules: Rule[];
  priorities: Priority[];
  conflicts: Conflict[];
};
const targets = [
    "identity.name",
    "identity.email",
    "profile.jobTitle",
    "profile.employeeNumber",
    "profile.employmentType",
    "profile.location",
    "profile.costCenter",
    "employment.active",
    "unit.name",
    "unit.description",
  ],
  domains = [
    "identity",
    "employment",
    "structure",
    "membership",
    "manager",
    "custom",
  ];
export function DirectoryMappingAdmin() {
  const [data, setData] = useState<Data | null>(null),
    [sourceId, setSourceId] = useState(""),
    [objectType, setObjectType] = useState("user"),
    [tab, setTab] = useState<"discovery" | "rules" | "conflicts" | "priority">(
      "discovery",
    ),
    [preview, setPreview] = useState<
      Array<{
        externalId: string;
        displayName: string;
        mapped: Record<string, unknown>;
        errors: string[];
      }>
    >([]),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const r = await fetch("/api/admin/directory-mapping"),
      b = await r.json();
    if (r.ok) {
      setData(b);
      setSourceId(
        (x) =>
          x ||
          b.sources.find((s: Source) =>
            ["microsoft_entra", "google_workspace"].includes(s.sourceType),
          )?.id ||
          b.sources[0]?.id ||
          "",
      );
    } else setMessage(b.error);
  }, []);
  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);
  async function send(payload: Record<string, unknown>) {
    setBusy(true);
    setMessage("Working…");
    try {
      const r = await fetch("/api/admin/directory-mapping", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }),
        b = await r.json();
      if (!r.ok) throw new Error(b.error);
      if (payload.action === "preview") setPreview(b.rows);
      else await load();
      setMessage(
        payload.action === "discover"
          ? `${b.count} fields discovered.`
          : payload.action === "conflicts.detect"
            ? `${b.count} conflicts found.`
            : "Mapping control updated.",
      );
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Request failed");
    } finally {
      setBusy(false);
    }
  }
  const source = data?.sources.find((x) => x.id === sourceId),
    fields =
      data?.fields.filter(
        (x) => x.sourceId === sourceId && x.objectType === objectType,
      ) ?? [],
    rules =
      data?.rules.filter(
        (x) => x.sourceId === sourceId && x.objectType === objectType,
      ) ?? [];
  function createRule(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    void send({
      action: "rule.save",
      id: null,
      sourceId,
      objectType,
      sourcePath: f.get("sourcePath"),
      targetPath: f.get("targetPath"),
      transform: f.get("transform"),
      transformConfig: {},
      required: f.get("required") === "on",
      active: true,
    });
  }
  function ordered(domain: string) {
    const ranks =
      data?.priorities
        .filter((x) => x.dataDomain === domain)
        .sort((a, b) => a.priority - b.priority) ?? [];
    return ranks
      .map((r) => data?.sources.find((s) => s.id === r.sourceId))
      .filter(Boolean) as Source[];
  }
  function move(domain: string, index: number, direction: number) {
    const list = ordered(domain),
      target = index + direction;
    if (target < 0 || target >= list.length) return;
    [list[index], list[target]] = [list[target], list[index]];
    void send({
      action: "priority.set",
      dataDomain: domain,
      sourceIds: list.map((x) => x.id),
    });
  }
  return (
    <main className="mapping-page">
      <header className="mapping-hero">
        <div>
          <span>Directory control plane</span>
          <h1>One truth, deliberately made.</h1>
          <p>
            See what providers contain, decide how fields translate, and make
            every conflict explainable.
          </p>
        </div>
        <strong>
          {data?.conflicts.filter((x) => x.status === "open").length ?? 0}
          <small>open conflicts</small>
        </strong>
      </header>
      {message && <p className="enterprise-message">{message}</p>}
      <nav className="mapping-tabs">
        {(["discovery", "rules", "conflicts", "priority"] as const).map((x) => (
          <button
            className={tab === x ? "active" : ""}
            onClick={() => setTab(x)}
            key={x}
          >
            {x}
          </button>
        ))}
      </nav>
      {tab !== "conflicts" && tab !== "priority" && (
        <section className="mapping-source">
          <label>
            Provider
            <select
              value={sourceId}
              onChange={(e) => setSourceId(e.target.value)}
            >
              {data?.sources.map((x) => (
                <option value={x.id} key={x.id}>
                  {x.displayName}
                </option>
              ))}
            </select>
          </label>
          <label>
            Object
            <select
              value={objectType}
              onChange={(e) => setObjectType(e.target.value)}
            >
              <option value="user">Users</option>
              <option value="group">Groups</option>
              <option value="team">Teams</option>
              <option value="org_unit">Organizational units</option>
              <option value="worker">HRIS workers</option>
            </select>
          </label>
          <div>
            <b>{source?.status}</b>
            <small>
              {source?.lastSyncedAt
                ? `Last imported ${new Date(source.lastSyncedAt).toLocaleString()}`
                : "No import yet"}
            </small>
          </div>
        </section>
      )}
      {tab === "discovery" && (
        <div className="mapping-columns">
          <section className="mapping-card">
            <header>
              <div>
                <span>Discovery</span>
                <h2>Available fields</h2>
              </div>
              <button
                disabled={busy || !sourceId}
                onClick={() => void send({ action: "discover", sourceId })}
              >
                Discover fields
              </button>
            </header>
            {fields.map((x) => (
              <article className="field-row" key={x.id}>
                <div>
                  <strong>{x.fieldPath}</strong>
                  <small>
                    {x.valueType} · seen {x.occurrenceCount} times
                  </small>
                </div>
                <code>{JSON.stringify(x.sampleValues[0])}</code>
              </article>
            ))}
            {!fields.length && (
              <p>Run discovery after the provider has imported a snapshot.</p>
            )}
          </section>
          <section className="mapping-card">
            <header>
              <div>
                <span>Preview</span>
                <h2>Before it writes</h2>
              </div>
              <button
                disabled={busy || !sourceId}
                onClick={() =>
                  void send({ action: "preview", sourceId, objectType })
                }
              >
                Generate preview
              </button>
            </header>
            {preview.map((x) => (
              <article className="preview-row" key={x.externalId}>
                <strong>{x.displayName || x.externalId}</strong>
                {Object.entries(x.mapped).map(([k, v]) => (
                  <div key={k}>
                    <span>{k}</span>
                    <b>{String(v)}</b>
                  </div>
                ))}
                {x.errors.map((e) => (
                  <em key={e}>{e}</em>
                ))}
              </article>
            ))}
            {!preview.length && (
              <p>Preview up to 20 source objects using the active rules.</p>
            )}
          </section>
        </div>
      )}
      {tab === "rules" && (
        <div className="mapping-columns">
          <section className="mapping-card">
            <header>
              <div>
                <span>Rules</span>
                <h2>Active translation</h2>
              </div>
            </header>
            {rules.map((x) => (
              <article className="rule-row" key={x.id}>
                <div>
                  <strong>{x.sourcePath}</strong>
                  <small>
                    {x.transform} → {x.targetPath}
                  </small>
                </div>
                <button
                  onClick={() => void send({ action: "rule.delete", id: x.id })}
                >
                  Remove
                </button>
              </article>
            ))}
          </section>
          <section className="mapping-card">
            <span>New rule</span>
            <h2>Translate a field</h2>
            <form className="mapping-form" onSubmit={createRule}>
              <label>
                Source field
                <input name="sourcePath" list="discovered" required />
                <datalist id="discovered">
                  {fields.map((x) => (
                    <option value={x.fieldPath} key={x.id} />
                  ))}
                </datalist>
              </label>
              <label>
                Quantum Room field
                <select name="targetPath">
                  {targets.map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </label>
              <label>
                Transform
                <select name="transform">
                  <option>copy</option>
                  <option>trim</option>
                  <option>lowercase</option>
                  <option>uppercase</option>
                  <option>boolean</option>
                  <option>first</option>
                  <option>join</option>
                  <option>template</option>
                  <option>ignore</option>
                </select>
              </label>
              <label>
                <input type="checkbox" name="required" /> Required
              </label>
              <button disabled={busy}>Create mapping</button>
            </form>
          </section>
        </div>
      )}
      {tab === "conflicts" && (
        <section className="mapping-card">
          <header>
            <div>
              <span>Conflicts</span>
              <h2>Values that disagree</h2>
            </div>
            <button
              disabled={busy}
              onClick={() => void send({ action: "conflicts.detect" })}
            >
              Scan conflicts
            </button>
          </header>
          {data?.conflicts.map((c) => (
            <article className="conflict-row" key={c.id}>
              <div>
                <strong>{c.entityKey}</strong>
                <small>
                  {c.fieldPath} · {c.status}
                </small>
              </div>
              <div>
                {c.candidates.map((v) => (
                  <button
                    key={v.sourceId}
                    disabled={c.status !== "open"}
                    onClick={() =>
                      void send({
                        action: "conflict.resolve",
                        id: c.id,
                        resolutionType: "selected_source",
                        sourceId: v.sourceId,
                      })
                    }
                  >
                    <span>{v.sourceName}</span>
                    <b>{String(v.value)}</b>
                  </button>
                ))}
              </div>
              {c.status === "open" && (
                <button
                  onClick={() =>
                    void send({
                      action: "conflict.resolve",
                      id: c.id,
                      resolutionType: "provider_priority",
                      sourceId: null,
                    })
                  }
                >
                  Use priority
                </button>
              )}
            </article>
          ))}
        </section>
      )}
      {tab === "priority" && (
        <div className="priority-grid">
          {domains.map((domain) => (
            <section className="mapping-card" key={domain}>
              <span>{domain}</span>
              <h2>{domain} authority</h2>
              {ordered(domain).map((s, i) => (
                <article className="priority-row" key={s.id}>
                  <b>{i + 1}</b>
                  <div>
                    <strong>{s.displayName}</strong>
                    <small>{s.sourceType}</small>
                  </div>
                  <button onClick={() => move(domain, i, -1)}>↑</button>
                  <button onClick={() => move(domain, i, 1)}>↓</button>
                </article>
              ))}
            </section>
          ))}
        </div>
      )}
    </main>
  );
}
