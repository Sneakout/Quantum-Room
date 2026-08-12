"use client";
import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";

type Kind = {
  id: string;
  key: string;
  label: string;
  description: string;
  icon: string;
  isSystem: boolean;
};
type Source = {
  id: string;
  sourceType: string;
  displayName: string;
  status: string;
  lastSyncedAt: string | null;
};
type Member = {
  id: string;
  name: string;
  email: string;
  applicationRole: string;
  active: boolean;
};
type Unit = {
  id: string;
  kindId: string;
  kindKey: string;
  kindLabel: string;
  icon: string;
  parentUnitId: string | null;
  name: string;
  description: string;
  status: string;
  effectiveFrom: string;
  effectiveUntil: string | null;
  sourceName: string;
};
type Membership = {
  id: string;
  unitId: string;
  userId: string;
  userName: string;
  role: string;
  isPrimary: boolean;
  effectiveFrom: string;
  effectiveUntil: string | null;
  sourceName: string;
};
type Relationship = {
  id: string;
  managerUserId: string;
  managerName: string;
  reportUserId: string;
  reportName: string;
  relationshipType: string;
  effectiveFrom: string;
  effectiveUntil: string | null;
  sourceName: string;
};
type Profile = {
  id: string;
  userId: string;
  userName: string;
  jobTitle: string | null;
  employmentStatus: string;
  location: string | null;
  sourceName: string;
  effectiveFrom: string;
};
type Event = {
  id: string;
  entityType: string;
  entityId: string | null;
  eventType: string;
  effectiveAt: string;
  actor: string;
};
type Graph = {
  at: string | null;
  kinds: Kind[];
  sources: Source[];
  members: Member[];
  units: Unit[];
  memberships: Membership[];
  relationships: Relationship[];
  profiles: Profile[];
  events: Event[];
};
const now = () => new Date().toISOString();
export function HierarchyAdmin({
  organizationName,
}: {
  organizationName: string;
}) {
  const [data, setData] = useState<Graph | null>(null),
    [message, setMessage] = useState(""),
    [view, setView] = useState<"structure" | "people" | "history">("structure"),
    [at, setAt] = useState("");
  const load = useCallback(async (value = "") => {
    const response = await fetch(
      `/api/admin/organization-graph${value ? `?at=${encodeURIComponent(new Date(value).toISOString())}` : ""}`,
    );
    const body = await response.json();
    if (response.ok) setData(body);
    else setMessage(body.error || "Could not load hierarchy");
  }, []);
  useEffect(() => {
    const initial=setTimeout(()=>{void load()},0);
    return ()=>clearTimeout(initial);
  }, [load]);
  async function send(payload: Record<string, unknown>) {
    setMessage("Saving change…");
    const response = await fetch("/api/admin/organization-graph", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body = await response.json();
    setMessage(
      response.ok
        ? "Organization graph updated"
        : body.error || "Could not save change",
    );
    if (response.ok) await load(at);
  }
  function formValues(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    return {
      form: event.currentTarget,
      values: Object.fromEntries(new FormData(event.currentTarget)),
    };
  }
  const children = useMemo(() => {
    const map = new Map<string | null, Unit[]>();
    for (const unit of data?.units.filter((x) => x.status === "active") ?? []) {
      const key = unit.parentUnitId;
      map.set(key, [...(map.get(key) ?? []), unit]);
    }
    return map;
  }, [data]);
  function branch(parent: string | null, depth = 0): React.ReactNode {
    return (children.get(parent) ?? []).map((unit) => (
      <article
        className="hierarchy-node"
        style={{ "--depth": depth } as React.CSSProperties}
        key={unit.id}
      >
        <div className="hierarchy-node-main">
          <i>{unit.icon}</i>
          <div>
            <strong>{unit.name}</strong>
            <small>
              {unit.kindLabel} ·{" "}
              {data?.memberships.filter((m) => m.unitId === unit.id).length ??
                0}{" "}
              people · {unit.sourceName}
            </small>
          </div>
          <details>
            <summary>Manage</summary>
            <form
              onSubmit={(e) => {
                const { values } = formValues(e);
                void send({
                  action: "unit.update",
                  unitId: unit.id,
                  kindId: String(values.kindId),
                  parentUnitId: values.parentUnitId || null,
                  name: values.name,
                  description: values.description,
                  status: values.status,
                  effectiveFrom: now(),
                  reason: values.reason,
                });
              }}
            >
              <input name="name" defaultValue={unit.name} />
              <select name="kindId" defaultValue={unit.kindId}>
                {data?.kinds.map((k) => (
                  <option value={k.id} key={k.id}>
                    {k.label}
                  </option>
                ))}
              </select>
              <select
                name="parentUnitId"
                defaultValue={unit.parentUnitId ?? ""}
              >
                <option value="">Top level</option>
                {data?.units
                  .filter((x) => x.id !== unit.id && x.status === "active")
                  .map((x) => (
                    <option value={x.id} key={x.id}>
                      {x.name}
                    </option>
                  ))}
              </select>
              <input
                name="description"
                defaultValue={unit.description}
                placeholder="Description"
              />
              <select name="status" defaultValue={unit.status}>
                <option value="active">Active</option>
                <option value="archived">Archive</option>
              </select>
              <input
                name="reason"
                defaultValue="Administrative update"
                required
              />
              <button>Save version</button>
            </form>
          </details>
        </div>
        {branch(unit.id, depth + 1)}
      </article>
    ));
  }
  return (
    <div className="hierarchy-page">
      <header className="hierarchy-hero">
        <div>
          <span>Organization graph</span>
          <h1>How {organizationName} works.</h1>
          <p>
            A source-tracked, historical map of structures, people and reporting
            relationships.
          </p>
        </div>
        <div>
          <a className="hierarchy-entra-link" href="/admin/hierarchy/entra">Microsoft Entra →</a>
          <a className="hierarchy-entra-link" href="/admin/hierarchy/google">Google Workspace →</a>
          <a className="hierarchy-entra-link" href="/admin/hierarchy/mapping">Mapping control →</a>
          <a className="hierarchy-entra-link" href="/admin/hierarchy/authority">AI authority →</a>
          <a className="hierarchy-entra-link" href="/admin/hierarchy/hris">HRIS & lifecycle →</a>
          <strong>
            {data?.units.filter((x) => x.status === "active").length ?? 0}
          </strong>
          <span>active units</span>
        </div>
      </header>
      {message && <p className="enterprise-message">{message}</p>}
      <nav className="hierarchy-tabs">
        {(["structure", "people", "history"] as const).map((x) => (
          <button
            className={view === x ? "active" : ""}
            onClick={() => setView(x)}
            key={x}
          >
            {x}
          </button>
        ))}
        <label>
          View as of
          <input
            type="datetime-local"
            value={at}
            onChange={(e) => setAt(e.target.value)}
          />
          <button onClick={() => load(at)}>Apply</button>
          <button
            onClick={() => {
              setAt("");
              void load();
            }}
          >
            Now
          </button>
        </label>
      </nav>
      {view === "structure" && (
        <div className="hierarchy-layout">
          <section className="hierarchy-canvas">
            <header>
              <div>
                <span>Current structure</span>
                <h2>
                  {data?.at
                    ? `Snapshot · ${new Date(data.at).toLocaleString()}`
                    : "Living organization"}
                </h2>
              </div>
              {data?.sources.map((s) => (
                <small key={s.id}>● {s.displayName}</small>
              ))}
            </header>
            <div className="hierarchy-tree">
              {branch(null)}
              {!data?.units.length && (
                <p>No units yet. Create the first one.</p>
              )}
            </div>
          </section>
          <aside className="hierarchy-tools">
            <section>
              <span>New organization unit</span>
              <form
                onSubmit={(e) => {
                  const { form, values } = formValues(e);
                  void send({
                    action: "unit.create",
                    kindId: values.kindId,
                    parentUnitId: values.parentUnitId || null,
                    name: values.name,
                    description: values.description || "",
                    effectiveFrom: now(),
                  });
                  form.reset();
                }}
              >
                <input name="name" placeholder="Customer Trust" required />
                <select name="kindId" required>
                  {data?.kinds.map((k) => (
                    <option value={k.id} key={k.id}>
                      {k.label}
                    </option>
                  ))}
                </select>
                <select name="parentUnitId">
                  <option value="">Top level</option>
                  {data?.units
                    .filter((x) => x.status === "active")
                    .map((x) => (
                      <option value={x.id} key={x.id}>
                        {x.name}
                      </option>
                    ))}
                </select>
                <textarea
                  name="description"
                  placeholder="What this unit is responsible for"
                />
                <button>Create unit</button>
              </form>
            </section>
            <section>
              <span>Custom unit type</span>
              <form
                onSubmit={(e) => {
                  const { form, values } = formValues(e);
                  void send({
                    action: "kind.create",
                    key: String(values.key).toLowerCase().replace(/\W+/g, "_"),
                    label: values.label,
                    description: values.description || "",
                    icon: values.icon || "○",
                  });
                  form.reset();
                }}
              >
                <input name="label" placeholder="Community" required />
                <input name="key" placeholder="community" required />
                <input name="icon" placeholder="○" maxLength={4} />
                <input name="description" placeholder="Meaning" />
                <button>Add type</button>
              </form>
            </section>
          </aside>
        </div>
      )}
      {view === "people" && (
        <div className="people-graph">
          <section className="hierarchy-tools people-tools">
            <section>
              <span>Employee profile</span>
              <form
                onSubmit={(e) => {
                  const { values } = formValues(e);
                  void send({
                    action: "profile.set",
                    userId: values.userId,
                    jobTitle: values.jobTitle || null,
                    employeeNumber: null,
                    employmentType: values.employmentType || null,
                    employmentStatus: values.employmentStatus || "active",
                    location: values.location || null,
                    timezone: null,
                    costCenter: null,
                    attributes: {},
                    effectiveFrom: now(),
                  });
                }}
              >
                <select name="userId">
                  {data?.members.map((m) => (
                    <option value={m.id} key={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
                <input name="jobTitle" placeholder="Job title" />
                <input name="employmentType" placeholder="Employment type" />
                <input name="location" placeholder="Location" />
                <select name="employmentStatus">
                  <option>active</option>
                  <option>leave</option>
                  <option>inactive</option>
                </select>
                <button>Save new profile version</button>
              </form>
            </section>
            <section>
              <span>Unit membership</span>
              <form
                onSubmit={(e) => {
                  const { values } = formValues(e);
                  void send({
                    action: "membership.set",
                    unitId: values.unitId,
                    userId: values.userId,
                    role: values.role || "member",
                    isPrimary: values.isPrimary === "on",
                    effectiveFrom: now(),
                  });
                }}
              >
                <select name="userId">
                  {data?.members.map((m) => (
                    <option value={m.id} key={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
                <select name="unitId">
                  {data?.units
                    .filter((x) => x.status === "active")
                    .map((x) => (
                      <option value={x.id} key={x.id}>
                        {x.name}
                      </option>
                    ))}
                </select>
                <input name="role" defaultValue="member" />
                <label>
                  <input type="checkbox" name="isPrimary" /> Primary membership
                </label>
                <button>Assign</button>
              </form>
            </section>
            <section>
              <span>Reporting relationship</span>
              <form
                onSubmit={(e) => {
                  const { values } = formValues(e);
                  void send({
                    action: "reporting.set",
                    managerUserId: values.managerUserId,
                    reportUserId: values.reportUserId,
                    relationshipType: values.relationshipType,
                    effectiveFrom: now(),
                  });
                }}
              >
                <select name="managerUserId">
                  {data?.members.map((m) => (
                    <option value={m.id} key={m.id}>
                      {m.name} · manager
                    </option>
                  ))}
                </select>
                <select name="reportUserId">
                  {data?.members.map((m) => (
                    <option value={m.id} key={m.id}>
                      {m.name} · report
                    </option>
                  ))}
                </select>
                <select name="relationshipType">
                  <option value="manager">Manager</option>
                  <option value="dotted_line">Dotted line</option>
                  <option value="functional_lead">Functional lead</option>
                  <option value="mentor">Mentor</option>
                </select>
                <button>Connect people</button>
              </form>
            </section>
          </section>
          <section className="people-directory">
            {data?.members.map((member) => {
              const profile = data.profiles.find((p) => p.userId === member.id),
                manager = data.relationships.find(
                  (r) =>
                    r.reportUserId === member.id &&
                    r.relationshipType === "manager",
                ),
                units = data.memberships.filter((m) => m.userId === member.id);
              return (
                <article key={member.id}>
                  <span>
                    {member.name
                      .split(/\s+/)
                      .map((x) => x[0])
                      .join("")
                      .slice(0, 2)}
                  </span>
                  <div>
                    <strong>{member.name}</strong>
                    <p>
                      {profile?.jobTitle || "Title not set"} ·{" "}
                      {profile?.location || "Location not set"}
                    </p>
                    <small>
                      {manager
                        ? `Reports to ${manager.managerName}`
                        : "Manager not set"}
                    </small>
                    <footer>
                      {units.map((x) => (
                        <b key={x.id}>
                          {data.units.find((u) => u.id === x.unitId)?.name} ·{" "}
                          {x.role}
                        </b>
                      ))}
                    </footer>
                  </div>
                </article>
              );
            })}
          </section>
        </div>
      )}
      {view === "history" && (
        <section className="hierarchy-history">
          <header>
            <span>Immutable change record</span>
            <h2>How the organization changed</h2>
          </header>
          {data?.events.map((event) => (
            <article key={event.id}>
              <i />
              <div>
                <strong>{event.eventType.replaceAll(".", " ")}</strong>
                <p>
                  {event.entityType} · {event.actor}
                </p>
              </div>
              <time>{new Date(event.effectiveAt).toLocaleString()}</time>
            </article>
          ))}
        </section>
      )}
    </div>
  );
}
