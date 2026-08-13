"use client";
import { useState } from "react";
export function PilotFeedback({
  meetings,
}: {
  meetings: Array<{ id: string; title: string; date: string }>;
}) {
  const [sent, setSent] = useState(false),
    [error, setError] = useState("");
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const r = await fetch("/api/pilot/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        meetingId: f.get("meetingId") || null,
        meetingQuality: Number(f.get("meetingQuality")),
        transcriptQuality: Number(f.get("transcriptQuality")),
        trustScore: Number(f.get("trustScore")),
        useAgain: f.get("useAgain") === "yes",
        issueCategory: f.get("issueCategory"),
        comment: f.get("comment"),
      }),
    });
    if (r.ok) setSent(true);
    else setError((await r.json()).error ?? "Could not send feedback.");
  }
  if (sent)
    return (
      <section className="feedback-thanks">
        <span>Thank you</span>
        <h1>Your experience is part of the product.</h1>
        <p>
          Your feedback is visible to the pilot administrators and will be
          reviewed before the pilot expands.
        </p>
      </section>
    );
  return (
    <div className="feedback-page">
      <header>
        <span>Controlled pilot</span>
        <h1>Tell us what felt true.</h1>
        <p>Two minutes. Honest feedback. No polished answers needed.</p>
      </header>
      <form onSubmit={submit}>
        <label>
          Meeting
          <select name="meetingId">
            <option value="">General pilot feedback</option>
            {meetings.map((m) => (
              <option key={m.id} value={m.id}>
                {m.title} · {new Date(m.date).toLocaleDateString()}
              </option>
            ))}
          </select>
        </label>
        {[
          ["meetingQuality", "Meeting quality"],
          ["transcriptQuality", "Transcript accuracy"],
          ["trustScore", "Trust in the results"],
        ].map(([name, label]) => (
          <fieldset key={name}>
            <legend>{label}</legend>
            <div>
              {[1, 2, 3, 4, 5].map((n) => (
                <label key={n}>
                  <input required type="radio" name={name} value={n} />
                  <span>{n}</span>
                </label>
              ))}
            </div>
            <small>1 = poor · 5 = excellent</small>
          </fieldset>
        ))}
        <fieldset>
          <legend>Would you use Quantum Room again?</legend>
          <div className="feedback-choice">
            <label>
              <input required type="radio" name="useAgain" value="yes" />
              <span>Yes</span>
            </label>
            <label>
              <input required type="radio" name="useAgain" value="no" />
              <span>Not yet</span>
            </label>
          </div>
        </fieldset>
        <label>
          What needs attention?
          <select name="issueCategory" defaultValue="none">
            <option value="none">Nothing blocked me</option>
            <option value="join">Joining</option>
            <option value="audio_video">Audio or video</option>
            <option value="transcript">Transcript</option>
            <option value="intelligence">Decisions or actions</option>
            <option value="agents">Agent behavior</option>
            <option value="privacy">Privacy or consent</option>
            <option value="other">Something else</option>
          </select>
        </label>
        <label>
          Anything else?
          <textarea
            name="comment"
            maxLength={3000}
            rows={5}
            placeholder="What happened, and what did you expect?"
          />
        </label>
        {error && <p className="form-error">{error}</p>}
        <button>Send private feedback</button>
      </form>
    </div>
  );
}
