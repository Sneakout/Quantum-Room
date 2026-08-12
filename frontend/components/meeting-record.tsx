"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { GovernancePanel } from "@/components/meeting-governance";
import { MeetingAuthorityReport } from "@/components/meeting-authority-report";
import {
  formatElapsedTime,
  groupTranscriptForDisplay,
} from "@/lib/transcript-format";

type Evidence = {
  id?: string;
  segmentId?: string;
  speakerName: string;
  text: string;
  startTimeMs: string;
};
type Outcome = {
  id: string;
  type: "decision" | "action" | "question" | "risk";
  title: string;
  details: string;
  ownerUserId: string | null;
  ownerName: string | null;
  dueDate: string | null;
  confidence: number;
  status: string;
  evidence: Evidence[];
  accepted?: boolean;
};
type Member = { id: string; name: string };
type RecordData = {
  meeting: { title: string; status: string; isHost: boolean };
  summary: { summaryText: string; status: string } | null;
  outcomes: Outcome[];
  transcript: Evidence[];
  members: Member[];
};

export function MeetingRecord({ meetingId }: { meetingId: string }) {
  const [data, setData] = useState<RecordData | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<
    "record" | "transcript" | "authority" | "governance"
  >("record");

  const load = useCallback(async () => {
    const response = await fetch(`/api/meetings/${meetingId}/intelligence`);
    const result = await response.json();
    if (!response.ok)
      throw new Error(result.error ?? "Could not load meeting record.");
    setData({
      ...result,
      outcomes: result.outcomes.map((item: Outcome) => ({
        ...item,
        accepted: true,
      })),
    });
  }, [meetingId]);
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/meetings/${meetingId}/intelligence`, {
      signal: controller.signal,
    })
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok)
          throw new Error(result.error ?? "Could not load meeting record.");
        setData({
          ...result,
          outcomes: result.outcomes.map((item: Outcome) => ({
            ...item,
            accepted: true,
          })),
        });
      })
      .catch((cause: Error) => {
        if (cause.name !== "AbortError") setError(cause.message);
      });
    return () => controller.abort();
  }, [meetingId]);

  async function generate() {
    setBusy(true);
    setError("");
    const response = await fetch(`/api/meetings/${meetingId}/intelligence`, {
      method: "POST",
    });
    const result = await response.json();
    if (!response.ok)
      setError(result.error ?? "Could not analyze this meeting.");
    else await load();
    setBusy(false);
  }

  async function confirm() {
    if (!data?.summary) return;
    setBusy(true);
    setError("");
    const response = await fetch(
      `/api/meetings/${meetingId}/intelligence/review`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          summary: data.summary.summaryText,
          outcomes: data.outcomes.map(
            ({ id, type, title, details, ownerUserId, dueDate, accepted }) => ({
              id,
              type,
              title,
              details,
              ownerUserId,
              dueDate: dueDate ?? "",
              accepted: accepted ?? true,
            }),
          ),
        }),
      },
    );
    const result = await response.json();
    if (!response.ok)
      setError(result.error ?? "Could not confirm this record.");
    else await load();
    setBusy(false);
  }

  function updateOutcome(id: string, values: Partial<Outcome>) {
    setData((current) =>
      current
        ? {
            ...current,
            outcomes: current.outcomes.map((item) =>
              item.id === id ? { ...item, ...values } : item,
            ),
          }
        : current,
    );
  }
  function addOutcome(type: Outcome["type"]) {
    setData((current) =>
      current
        ? {
            ...current,
            outcomes: [
              ...current.outcomes,
              {
                id: `new:${crypto.randomUUID()}`,
                type,
                title: "",
                details: "",
                ownerUserId: null,
                ownerName: null,
                dueDate: null,
                confidence: 1,
                status: "draft",
                evidence: [],
                accepted: true,
              },
            ],
          }
        : current,
    );
  }

  if (!data)
    return (
      <main className="record-loading">
        <span className="loading-ring" />
        <p>{error || "Opening the meeting record…"}</p>
      </main>
    );
  const isConfirmed = data.meeting.status === "confirmed";
  return (
    <main className="record-page">
      <header className="record-header">
        <Link href="/home" className="record-brand">
          <span className="brand-mark">Q</span>
          <span>Quantum Room</span>
        </Link>
        <div className="record-heading">
          <span>
            {isConfirmed ? "Confirmed record" : "Human review required"}
          </span>
          <h1>{data.meeting.title}</h1>
          <p>
            {data.transcript.length} transcript moments · {data.outcomes.length}{" "}
            proposed outcomes
          </p>
        </div>
        {data.meeting.isHost && data.summary && !isConfirmed ? (
          <button className="confirm-record" disabled={busy} onClick={confirm}>
            Confirm meeting record
          </button>
        ) : (
          <Link className="confirm-record" href="/home">
            Back to home
          </Link>
        )}
      </header>
      <nav className="record-tabs">
        <button
          className={tab === "record" ? "active" : ""}
          onClick={() => setTab("record")}
        >
          Summary & outcomes
        </button>
        <button
          className={tab === "transcript" ? "active" : ""}
          onClick={() => setTab("transcript")}
        >
          Full transcript
        </button>
        <button
          className={tab === "authority" ? "active" : ""}
          onClick={() => setTab("authority")}
        >
          Authority reasoning
        </button>
        <button
          className={tab === "governance" ? "active" : ""}
          onClick={() => setTab("governance")}
        >
          Recording & audit
        </button>
      </nav>
      {error ? <p className="record-error">{error}</p> : null}
      {tab === "governance" ? (
        <GovernancePanel meetingId={meetingId} />
      ) : tab === "authority" ? (
        <MeetingAuthorityReport meetingId={meetingId} />
      ) : tab === "transcript" ? (
        <section className="transcript-record">
          <h2>What was said</h2>
          {groupTranscriptForDisplay(data.transcript).map((segment) => (
            <article key={segment.id ?? segment.segmentId}>
              <time>{formatElapsedTime(segment.startTimeMs)}</time>
              <div>
                <strong>{segment.speakerName}</strong>
                <p>{segment.text}</p>
              </div>
            </article>
          ))}
        </section>
      ) : (
        <div className="record-layout">
          <section className="record-main">
            {!data.summary ? (
              <div className="generate-card">
                <span>✦</span>
                <h2>Turn this conversation into accountable work</h2>
                <p>
                  Quantum Room will propose a summary, decisions, actions, open
                  questions, and risks. Nothing becomes organizational memory
                  until the host reviews it.
                </p>
                {data.meeting.isHost ? (
                  <button
                    disabled={busy || !data.transcript.length}
                    onClick={generate}
                  >
                    {busy ? "Analyzing transcript…" : "Generate meeting record"}
                  </button>
                ) : (
                  <p>Waiting for the host to generate the record.</p>
                )}
              </div>
            ) : (
              <>
                <section className="summary-editor">
                  <span className="section-kicker">Executive summary</span>
                  {isConfirmed ? (
                    <p>{data.summary.summaryText}</p>
                  ) : (
                    <textarea
                      value={data.summary.summaryText}
                      onChange={(event) =>
                        setData({
                          ...data,
                          summary: {
                            ...data.summary!,
                            summaryText: event.target.value,
                          },
                        })
                      }
                    />
                  )}
                </section>
                <div className="outcome-heading">
                  <div>
                    <span className="section-kicker">
                      Evidence-linked outcomes
                    </span>
                    <h2>What this meeting changed</h2>
                  </div>
                  <span>
                    {data.outcomes.filter((item) => item.accepted).length}{" "}
                    selected
                  </span>
                </div>
                {!isConfirmed ? (
                  <div className="add-outcomes">
                    <span>Add missing outcome</span>
                    {(["decision", "action", "question", "risk"] as const).map(
                      (type) => (
                        <button onClick={() => addOutcome(type)} key={type}>
                          ＋ {type}
                        </button>
                      ),
                    )}
                  </div>
                ) : null}
                {data.outcomes.length ? (
                  data.outcomes.map((outcome) => (
                    <article
                      className={`outcome-card ${!outcome.accepted ? "rejected" : ""}`}
                      key={outcome.id}
                    >
                      <div className="outcome-top">
                        <span className={`outcome-type ${outcome.type}`}>
                          {outcome.type}
                        </span>
                        <span>
                          {Math.round(outcome.confidence * 100)}% confidence
                        </span>
                        {!isConfirmed && (
                          <label>
                            <input
                              type="checkbox"
                              checked={outcome.accepted}
                              onChange={(event) =>
                                updateOutcome(outcome.id, {
                                  accepted: event.target.checked,
                                })
                              }
                            />{" "}
                            Keep
                          </label>
                        )}
                      </div>
                      {isConfirmed ? (
                        <>
                          <h3>{outcome.title}</h3>
                          <p>{outcome.details}</p>
                        </>
                      ) : (
                        <>
                          <input
                            className="outcome-title-input"
                            value={outcome.title}
                            onChange={(event) =>
                              updateOutcome(outcome.id, {
                                title: event.target.value,
                              })
                            }
                          />
                          <textarea
                            value={outcome.details}
                            onChange={(event) =>
                              updateOutcome(outcome.id, {
                                details: event.target.value,
                              })
                            }
                          />
                        </>
                      )}
                      {outcome.type === "action" && (
                        <div className="outcome-fields">
                          <label>
                            Owner
                            <select
                              disabled={isConfirmed}
                              value={outcome.ownerUserId ?? ""}
                              onChange={(event) =>
                                updateOutcome(outcome.id, {
                                  ownerUserId: event.target.value || null,
                                  ownerName:
                                    data.members.find(
                                      (m) => m.id === event.target.value,
                                    )?.name ?? null,
                                })
                              }
                            >
                              <option value="">Unassigned</option>
                              {data.members.map((member) => (
                                <option value={member.id} key={member.id}>
                                  {member.name}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label>
                            Due date
                            <input
                              disabled={isConfirmed}
                              type="date"
                              value={outcome.dueDate ?? ""}
                              onChange={(event) =>
                                updateOutcome(outcome.id, {
                                  dueDate: event.target.value,
                                })
                              }
                            />
                          </label>
                        </div>
                      )}
                      <details className="evidence">
                        <summary>
                          {outcome.evidence.length} supporting transcript{" "}
                          {outcome.evidence.length === 1 ? "moment" : "moments"}
                        </summary>
                        {outcome.evidence.map((item) => (
                          <blockquote key={item.segmentId ?? item.id}>
                            <span>
                              {formatElapsedTime(item.startTimeMs)} ·{" "}
                              {item.speakerName}
                            </span>
                            “{item.text}”
                          </blockquote>
                        ))}
                      </details>
                    </article>
                  ))
                ) : (
                  <p className="empty-outcomes">
                    No explicit decisions, commitments, questions, or risks were
                    supported by the transcript.
                  </p>
                )}
              </>
            )}
          </section>
          <aside className="record-principle">
            <span>Why review matters</span>
            <h3>
              AI proposes.
              <br />
              People decide.
            </h3>
            <p>
              Every item must be traceable to the conversation. Edits and
              confirmations are kept in the meeting history.
            </p>
          </aside>
        </div>
      )}
    </main>
  );
}
