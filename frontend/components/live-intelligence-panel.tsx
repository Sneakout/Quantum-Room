"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatElapsedTime } from "@/lib/transcript-format";
type Evidence = {
  segmentId: string;
  speakerUserId: string;
  speakerName: string;
  text: string;
  startTimeMs: string;
  endTimeMs: string;
  stance: "supports" | "conflicts" | "ambiguous";
  explanation: string;
};
type Item = {
  id: string;
  type: "topic" | "decision" | "action" | "question" | "risk" | "unresolved";
  title: string;
  details: string;
  confidence: number;
  status: string;
  ownerUserId: string | null;
  ownerName: string | null;
  dueDate: string | null;
  ownershipStatus: string | null;
  evidence: Evidence[];
};
type Member = { id: string; name: string };
type Data = {
  items: Item[];
  members: Member[];
  userId: string;
  canConfirm: boolean;
};
export function LiveIntelligencePanel({ meetingId }: { meetingId: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const audio = useRef<HTMLAudioElement | null>(null);
  const load = useCallback(async () => {
    const r = await fetch(`/api/meetings/${meetingId}/live-intelligence`);
    if (r.ok) setData(await r.json());
  }, [meetingId]);
  const detect = useCallback(async () => {
    await fetch(`/api/meetings/${meetingId}/live-intelligence`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "detect" }),
    });
    await load();
  }, [load, meetingId]);
  useEffect(() => {
    const first = window.setTimeout(load, 0);
    const refresh = window.setInterval(load, 3000);
    return () => {
      clearTimeout(first);
      clearInterval(refresh);
    };
  }, [load]);
  useEffect(() => {
    if (!data?.canConfirm) return;
    const first = window.setTimeout(detect, 2500);
    const timer = window.setInterval(detect, 15000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [data?.canConfirm, detect]);
  async function act(body: Record<string, unknown>, key: string) {
    setBusy(key);
    setError("");
    const r = await fetch(`/api/meetings/${meetingId}/live-intelligence`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const result = await r.json();
    if (!r.ok) setError(result.error || "Could not update live intelligence.");
    await load();
    setBusy("");
  }
  function replay(id: string) {
    audio.current?.pause();
    const player = new Audio(
      `/api/meetings/${meetingId}/transcript/audio?segmentId=${id}`,
    );
    audio.current = player;
    player
      .play()
      .catch(() => setError("This earlier moment has no replayable audio."));
  }
  const forming = useMemo(
    () =>
      data?.items.filter((i) => ["forming", "reopened"].includes(i.status)) ??
      [],
    [data],
  );
  const confirmed = useMemo(
    () => data?.items.filter((i) => i.status === "confirmed") ?? [],
    [data],
  );
  const topics =
    data?.items.filter((i) => i.type === "topic" && i.status !== "dismissed") ??
    [];
  if (!data)
    return (
      <div className="intelligence-loading">
        <span className="loading-ring" />
        <p>Understanding the conversation…</p>
      </div>
    );
  return (
    <div className="live-understanding">
      <header>
        <span>Live understanding</span>
        <b>{forming.length} need clarity</b>
      </header>
      {error ? <p className="intelligence-error">{error}</p> : null}
      {topics[0] ? (
        <section className="current-topic">
          <span>Current topic</span>
          <h2>{topics[0].title}</h2>
          <p>{topics[0].details}</p>
        </section>
      ) : null}
      {forming.some((i) => i.type === "decision") ? (
        <div className="forming-prompt">
          <i>✦</i>
          <div>
            <b>A decision is forming</b>
            <span>Confirm only when the room has genuinely agreed.</span>
          </div>
        </div>
      ) : null}
      <section className="detected-items">
        {forming.map((item) => (
          <IntelligenceCard
            key={item.id}
            item={item}
            data={data}
            busy={busy}
            replay={replay}
            act={act}
          />
        ))}
        {!forming.length ? (
          <div className="intelligence-calm">
            <span>◇</span>
            <b>No unresolved signal right now</b>
            <p>
              Quantum Room will surface decisions, commitments, questions, and
              risks when the transcript provides enough evidence.
            </p>
          </div>
        ) : null}
      </section>
      {confirmed.length ? (
        <section className="confirmed-live">
          <header>
            <span>Confirmed in this room</span>
            <b>{confirmed.length}</b>
          </header>
          {confirmed.map((item) => (
            <IntelligenceCard
              key={item.id}
              item={item}
              data={data}
              busy={busy}
              replay={replay}
              act={act}
            />
          ))}
        </section>
      ) : null}
    </div>
  );
}
function IntelligenceCard({
  item,
  data,
  busy,
  replay,
  act,
}: {
  item: Item;
  data: Data;
  busy: string;
  replay: (id: string) => void;
  act: (body: Record<string, unknown>, key: string) => Promise<void>;
}) {
  const weak =
    item.confidence < 0.68 ||
    item.evidence.some((e) => e.stance === "ambiguous");
  const conflict = item.evidence.some((e) => e.stance === "conflicts");
  return (
    <article className={`intelligence-item ${item.type} ${weak ? "weak" : ""}`}>
      <div className="item-heading">
        <span>
          {icon(item.type)} {item.type}
        </span>
        <b>{Math.round(item.confidence * 100)}%</b>
      </div>
      <h3>{item.title}</h3>
      <p>{item.details}</p>
      {conflict ? (
        <div className="conflict-warning">
          Conflicting evidence is present—review before confirming.
        </div>
      ) : weak ? (
        <div className="weak-warning">Evidence is weak or ambiguous.</div>
      ) : null}
      <details className="live-evidence">
        <summary>{item.evidence.length} evidence moments</summary>
        {item.evidence.map((e) => (
          <article className={e.stance} key={e.segmentId}>
            <div>
              <b>{e.speakerName}</b>
                  <time>{formatElapsedTime(e.startTimeMs)}</time>
              <em>{e.stance}</em>
            </div>
            <p>“{e.text}”</p>
            {e.explanation ? <small>{e.explanation}</small> : null}
            <footer>
              <button onClick={() => replay(e.segmentId)}>▶ Replay</button>
              <select
                aria-label="Correct speaker attribution"
                value={e.speakerUserId}
                onChange={(x) =>
                  act(
                    {
                      action: "correct_attribution",
                      segmentId: e.segmentId,
                      speakerUserId: x.target.value,
                      reason: "Participant correction",
                    },
                    e.segmentId,
                  )
                }
              >
                {data.members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </footer>
          </article>
        ))}
      </details>
      {item.type === "action" ? (
        <ActionAssignment item={item} data={data} act={act} />
      ) : null}
      <footer className="item-actions">
        {data.canConfirm && ["forming", "reopened"].includes(item.status) ? (
          <>
            <button
              disabled={!!busy}
              className="confirm"
              onClick={() =>
                act({ action: "confirm", itemId: item.id }, item.id)
              }
            >
              Confirm
            </button>
            <button
              disabled={!!busy}
              onClick={() =>
                act({ action: "dismiss", itemId: item.id }, item.id)
              }
            >
              Dismiss
            </button>
          </>
        ) : null}
        {data.canConfirm && item.status === "confirmed" ? (
          <button
            onClick={() => act({ action: "reopen", itemId: item.id }, item.id)}
          >
            Reopen
          </button>
        ) : null}
      </footer>
    </article>
  );
}
function ActionAssignment({
  item,
  data,
  act,
}: {
  item: Item;
  data: Data;
  act: (b: Record<string, unknown>, k: string) => Promise<void>;
}) {
  const [owner, setOwner] = useState(item.ownerUserId ?? "");
  const [due, setDue] = useState(item.dueDate ?? "");
  return (
    <div className="action-assignment">
      <label>
        Owner
        <select
          value={owner}
          onChange={(e) => setOwner(e.target.value)}
          disabled={!data.canConfirm}
        >
          <option value="">Unassigned</option>
          {data.members.map((m) => (
            <option value={m.id} key={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Due
        <input
          type="date"
          value={due}
          onChange={(e) => setDue(e.target.value)}
          disabled={!data.canConfirm}
        />
      </label>
      {data.canConfirm ? (
        <button
          onClick={() =>
            act(
              {
                action: "assign",
                itemId: item.id,
                ownerUserId: owner || null,
                dueDate: due || null,
              },
              `assign-${item.id}`,
            )
          }
        >
          Assign
        </button>
      ) : null}
      {item.ownerUserId === data.userId &&
      item.ownershipStatus === "pending" ? (
        <div>
          <button
            onClick={() =>
              act({ action: "accept_owner", itemId: item.id }, item.id)
            }
          >
            Accept ownership
          </button>
          <button
            onClick={() =>
              act({ action: "decline_owner", itemId: item.id }, item.id)
            }
          >
            Decline
          </button>
        </div>
      ) : null}
      {item.ownershipStatus ? (
        <small className={item.ownershipStatus}>{item.ownershipStatus}</small>
      ) : null}
    </div>
  );
}
function icon(type: Item["type"]) {
  return type === "decision"
    ? "◇"
    : type === "action"
      ? "✓"
      : type === "question"
        ? "?"
        : type === "risk"
          ? "!"
          : type === "unresolved"
            ? "○"
            : "◌";
}
