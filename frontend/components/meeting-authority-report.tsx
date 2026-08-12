"use client";
import { useEffect, useState } from "react";
type Evaluation = {
  id: string;
  title: string;
  type: string;
  status: string;
  reason: string;
  evidence: Array<{ type: string; label: string; explanation: string }>;
  escalation: Array<{ recommendedUser: string | null; reason: string }>;
};
export function MeetingAuthorityReport({ meetingId }: { meetingId: string }) {
  const [items, setItems] = useState<Evaluation[] | null>(null),
    [error, setError] = useState("");
  useEffect(() => {
    const c = new AbortController();
    fetch(`/api/meetings/${meetingId}/authority`, { signal: c.signal })
      .then(async (r) => {
        const b = await r.json();
        if (!r.ok) throw new Error(b.error);
        setItems(b.evaluations);
      })
      .catch((e) => {
        if (e.name !== "AbortError") setError(e.message);
      });
    return () => c.abort();
  }, [meetingId]);
  if (!items)
    return (
      <section className="authority-report">
        <p>{error || "Loading authority reasoning…"}</p>
      </section>
    );
  return (
    <section className="authority-report">
      <header>
        <span>Authority reasoning</span>
        <h2>Why these outcomes are—or are not—valid</h2>
        <p>Policy checks are separate from AI confidence.</p>
      </header>
      {items.map((x) => (
        <article key={x.id}>
          <div className="authority-result">
            <i className={x.status} />
            <div>
              <strong>{x.title}</strong>
              <small>
                {x.type} · {x.status.replaceAll("_", " ")}
              </small>
            </div>
          </div>
          <p>{x.reason}</p>
          <details>
            <summary>{x.evidence.length} reasoning evidence items</summary>
            {x.evidence.map((e, i) => (
              <div className="reason-evidence" key={`${e.type}-${i}`}>
                <b>{e.label}</b>
                <span>{e.explanation}</span>
              </div>
            ))}
          </details>
          {x.escalation.map((e, i) => (
            <aside key={i}>
              <strong>
                Recommended escalation
                {e.recommendedUser ? ` · ${e.recommendedUser}` : ""}
              </strong>
              <p>{e.reason}</p>
            </aside>
          ))}
        </article>
      ))}
      {!items.length && (
        <p>
          No decision or action evaluations exist yet. Generate the meeting
          record first.
        </p>
      )}
    </section>
  );
}
