"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";

type CreatedInvitation = {
  title: string;
  url: string;
  meetingCode: string;
  passcode: string;
  text: string;
};

export function CreateMeetingForm({commitments=[]}:{commitments?:Array<{id:string;title:string;ownerName:string|null;dueDate:string|null}>}) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [meetingId, setMeetingId] = useState("");
  const [invitation, setInvitation] = useState<CreatedInvitation | null>(null);
  const [copied, setCopied] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError("");
    const form = new FormData(event.currentTarget);
    const participantEmails = String(form.get("participantEmails") ?? "")
      .split(/[\n,]/)
      .map((email) => email.trim())
      .filter(Boolean);
    const carryActionIds=form.getAll("carryActionIds").map(String);

    const response = await fetch("/api/meetings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: form.get("title"),
        description: form.get("description"),
        agenda: form.get("agenda"),
        scheduledStart: form.get("scheduledStart"),
        durationMinutes: form.get("durationMinutes"),
        participantEmails,
        carryActionIds,
      }),
    });
    const result = (await response.json()) as { meetingId?: string; invitation?: CreatedInvitation; error?: string };
    setLoading(false);

    if (!response.ok || !result.meetingId) {
      setError(result.error ?? "Could not create the meeting.");
      return;
    }

    if (!result.invitation) {
      router.push(`/meetings/${result.meetingId}`);
      router.refresh();
      return;
    }

    setMeetingId(result.meetingId);
    setInvitation(result.invitation);
  }

  async function copyInvitation() {
    if (!invitation) return;
    await navigator.clipboard.writeText(invitation.text);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  }

  if (invitation) return (
    <section className="meeting-created-card" aria-live="polite">
      <span className="meeting-created-mark">✓</span>
      <p className="eyebrow">Meeting created</p>
      <h2>{invitation.title}</h2>
      <p className="meeting-created-intro">Your room is ready. Share this invitation with anyone you want to attend.</p>
      <div className="meeting-created-details">
        <span><small>Meeting ID</small><strong>{invitation.meetingCode.replace(/(\d{3})(?=\d)/g, "$1 ")}</strong></span>
        <span><small>Passcode</small><strong>{invitation.passcode}</strong></span>
      </div>
      <label className="meeting-created-link"><span>Guest join link</span><input readOnly value={invitation.url}/></label>
      <div className="meeting-created-actions">
        <button className="secondary-button" onClick={copyInvitation} type="button">{copied ? "Invitation copied" : "Copy invitation"}</button>
        <button className="new-meeting-button" onClick={()=>router.push(`/meetings/${meetingId}`)} type="button">Open meeting →</button>
      </div>
      <p className="meeting-created-note">Guests enter the passcode, then wait for the host to admit them. You can change these controls inside the meeting.</p>
    </section>
  );

  return (
    <form className="meeting-form" onSubmit={submit}>
      <label>
        Meeting title
        <input name="title" minLength={2} maxLength={160} required />
      </label>
      {commitments.length?<fieldset className="preparation-commitments"><legend>Previous commitments</legend><p>Carry unresolved work into this meeting so the team sees it during preparation.</p>{commitments.map(item=><label key={item.id}><input type="checkbox" name="carryActionIds" value={item.id}/><span><b>{item.title}</b><small>{item.ownerName||"Unassigned"}{item.dueDate?` · due ${item.dueDate}`:""}</small></span></label>)}</fieldset>:null}
      <div className="meeting-form-row">
        <label>
          Date and time
          <input name="scheduledStart" type="datetime-local" required />
        </label>
        <label>
          Duration
          <select name="durationMinutes" defaultValue="30">
            <option value="15">15 minutes</option>
            <option value="30">30 minutes</option>
            <option value="45">45 minutes</option>
            <option value="60">60 minutes</option>
          </select>
        </label>
      </div>
      <label>
        Description
        <textarea name="description" maxLength={1000} rows={3} />
      </label>
      <label>
        Agenda
        <textarea name="agenda" maxLength={4000} rows={5} />
      </label>
      <label>
        Internal participant emails
        <textarea
          name="participantEmails"
          placeholder="One email per line. Each person must already belong to this organization."
          rows={4}
        />
      </label>
      <div className="meeting-consent-summary">
        <strong>Transcription notice</strong>
        <p>
          Every participant must consent before media is sent. Consent is stored
          with the meeting policy version and timestamp.
        </p>
      </div>
      {error ? <p className="form-error">{error}</p> : null}
      <button className="new-meeting-button form-submit" disabled={loading} type="submit">
        {loading ? "Creating…" : "Create meeting"}
      </button>
    </form>
  );
}
