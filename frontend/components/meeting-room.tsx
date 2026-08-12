"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  LiveKitRoom,
  PreJoin,
  type LocalUserChoices,
} from "@livekit/components-react";
import { DisconnectReason } from "livekit-client";
import "@livekit/components-styles";
import { MeetingExperience } from "@/components/meeting-experience";

type ConnectionDetails = {
  token: string;
  serverUrl: string;
  participantName: string;
  waiting?: boolean;
  message?: string;
};

type MeetingRoomProps = {
  meetingId: string;
  meetingTitle: string;
  participantName: string;
  isHost: boolean;
  canModerate: boolean;
  carriedCommitments:Array<{id:string;title:string;ownerName:string|null;dueDate:string|null;sourceMeetingTitle:string}>;
};

const subscribeToBrowserEnvironment = () => () => {};

function mediaCaptureIsAvailable() {
  return typeof window !== "undefined"
    && window.isSecureContext
    && typeof navigator.mediaDevices?.getUserMedia === "function";
}

export function MeetingRoom({
  meetingId,
  meetingTitle,
  participantName,
  isHost,
  canModerate,
  carriedCommitments,
}: MeetingRoomProps) {
  const canCaptureMedia = useSyncExternalStore(
    subscribeToBrowserEnvironment,
    mediaCaptureIsAvailable,
    () => false,
  );
  const [choices, setChoices] = useState<LocalUserChoices | null>(null);
  const [connection, setConnection] = useState<ConnectionDetails | null>(null);
  const [error, setError] = useState("");
  const [consented, setConsented] = useState(false);
  const [recordingConsented, setRecordingConsented] = useState(false);
  const [policyVersion, setPolicyVersion] = useState("v2");
  const [ending, setEnding] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const connectionId = useRef(crypto.randomUUID());
  const intentionalLeave = useRef(false);

  useEffect(()=>{const controller=new AbortController();fetch(`/api/meetings/${meetingId}/recording`,{signal:controller.signal}).then(r=>r.ok?r.json():null).then(d=>{if(d?.policy?.policyVersion)setPolicyVersion(d.policy.policyVersion)}).catch(()=>undefined);return()=>controller.abort()},[meetingId]);

  const recordAttendance = useCallback(async (eventType: "joined" | "left" | "reconnected", metadata?: Record<string, string>) => {
    const body = JSON.stringify({ eventType, connectionId: connectionId.current, metadata });
    if (eventType === "left") {
      navigator.sendBeacon(`/api/meetings/${meetingId}/attendance`, new Blob([body], { type: "application/json" }));
      return;
    }
    await fetch(`/api/meetings/${meetingId}/attendance`, { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true });
  }, [meetingId]);

  async function endMeeting(force=false) {
    setEnding(true);
    const response = await fetch(`/api/meetings/${meetingId}/end`, { method: "POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({force}) });
    if (response.ok) window.location.reload();
    else { const result = await response.json(); if(response.status===409&&result.unresolved?.length){const names=result.unresolved.map((x:{title:string})=>`• ${x.title}`).join("\n");setEnding(false);if(window.confirm(`What remains unresolved?\n\n${names}\n\nEnd anyway and carry these into the meeting record?`))await endMeeting(true);return}setError(result.error ?? "Could not end the meeting."); setEnding(false); }
  }

  const leaveMeeting = useCallback(() => {
    intentionalLeave.current = true;
    recordAttendance("left", { reason: "participant_left" }).finally(() => setChoices(null));
  }, [recordAttendance]);

  useEffect(() => {
    if (!choices) {
      return;
    }

    const controller = new AbortController();
    let retryTimer: number | undefined;

    async function connect() {
      setError("");
      const response = await fetch("/api/livekit-token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ meetingId }),
        signal: controller.signal,
      });
      const result = (await response.json()) as ConnectionDetails & {
        error?: string;
      };

      if (response.status === 202 && result.waiting) {
        setWaiting(true);
        retryTimer = window.setTimeout(() => connect().catch(() => undefined), 3000);
        return;
      }

      if (!response.ok) {
        setWaiting(false);
        setError(result.error ?? "Could not enter the meeting.");
        return;
      }

      setWaiting(false);
      setConnection(result);
    }

    connect().catch((cause: unknown) => {
      if (cause instanceof Error && cause.name !== "AbortError") {
        setError("Could not connect to the meeting service.");
      }
    });

    return () => { controller.abort(); if (retryTimer) window.clearTimeout(retryTimer); };
  }, [choices, meetingId]);

  async function joinMeeting(values: LocalUserChoices) {
    if (!consented) {
      setError("Confirm the transcription notice before joining.");
      return;
    }
    const response = await fetch(`/api/meetings/${meetingId}/consent`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ transcription: true, recording: recordingConsented, policyVersion }),
    });
    if (!response.ok) {
      const result = (await response.json()) as { error?: string };
      setError(result.error ?? "Could not record consent.");
      return;
    }
    setChoices(values);
  }

  if (!choices) {
    return (
      <main className="prejoin-shell" data-lk-theme="default">
        <header className="room-brand">
          <span className="brand-mark">Q</span>
          <div>
            <strong>{meetingTitle}</strong>
            <span>Quantum Room prototype</span>
          </div>
        </header>
        <section className="prejoin-card">
          {!canCaptureMedia ? (
            <div className="media-security-notice" role="alert">
              <span aria-hidden="true">!</span>
              <div>
                <strong>Camera and microphone need a secure address</strong>
                <p>
                  This page was opened over an unsecured network address. Open
                  the app at <code>http://localhost:3000</code> on this computer,
                  or serve it through HTTPS when joining from another device.
                </p>
              </div>
            </div>
          ) : null}
          <div className="consent-notice">
            <span aria-hidden="true">◉</span>
            <div>
              <strong>Prototype meeting notice</strong>
              <p>
                Camera and microphone media will be sent through the configured
                meeting service. The meeting is prepared for live transcription.
              </p>
            </div>
          </div>
          {carriedCommitments.length?<section className="room-preparation"><span>Carried into this room</span><h2>Previous commitments</h2>{carriedCommitments.map(item=><article key={item.id}><b>{item.title}</b><small>{item.ownerName||"Unassigned"}{item.dueDate?` · due ${item.dueDate}`:""} · from {item.sourceMeetingTitle}</small></article>)}</section>:null}
          <label className="consent-checkbox">
            <input
              checked={consented}
              onChange={(event) => setConsented(event.target.checked)}
              type="checkbox"
            />
            <span>
              I consent to transcription policy {policyVersion} and understand that the
              meeting record will be available to authorized participants.
            </span>
          </label>
          <label className="consent-checkbox">
            <input checked={recordingConsented} onChange={(event)=>setRecordingConsented(event.target.checked)} type="checkbox"/>
            <span>I consent to audio, video, and screen-share recording if the host starts it. A visible reminder will remain on screen.</span>
          </label>
          {error ? <p className="form-error">{error}</p> : null}
          {canCaptureMedia ? (
            <PreJoin
              defaults={{
                username: participantName,
                videoEnabled: true,
                audioEnabled: true,
              }}
              joinLabel={`Join ${meetingTitle}`}
              onSubmit={joinMeeting}
              persistUserChoices
            />
          ) : null}
        </section>
      </main>
    );
  }

  if (error) {
    return (
      <main className="room-message">
        <span className="brand-mark">Q</span>
        <h1>We couldn&apos;t open the room</h1>
        <p>{error}</p>
        <button onClick={() => setChoices(null)} type="button">
          Return to device check
        </button>
      </main>
    );
  }

  if (waiting) {
    return <main className="room-message waiting-room"><span className="waiting-orbit"><i/><i/><i/></span><h1>Waiting for the host</h1><p>You’re authorized for this organization. The host has been notified and can admit you from the room.</p><button onClick={() => { setChoices(null); setWaiting(false); }} type="button">Leave waiting room</button></main>;
  }

  if (!connection) {
    return (
      <main className="room-message">
        <span className="loading-ring" />
        <h1>Preparing your meeting room</h1>
        <p>Creating a secure, short-lived connection…</p>
      </main>
    );
  }

  return (
    <main className="live-room" data-lk-theme="default">
      <LiveKitRoom
        audio={choices.audioEnabled}
        connect
        connectOptions={{ maxRetries: 5 }}
        onConnected={() => { recordAttendance("joined", { source: "livekit_connected" }).catch(() => undefined); }}
        onDisconnected={(reason) => {
          recordAttendance("left", { reason: String(reason ?? "unknown") }).catch(() => undefined);
          setConnection(null);
          setChoices(null);
          if (!intentionalLeave.current) {
            setError(reason === DisconnectReason.DUPLICATE_IDENTITY
              ? "This account joined the meeting in another tab or device. This connection was closed to prevent duplicate participation."
              : reason === DisconnectReason.ROOM_DELETED
                ? "The host ended the meeting for everyone."
                : "The meeting connection ended. You can return to the device check and join again.");
          }
        }}
        onError={(cause) => setError(`The meeting connection failed: ${cause.message}`)}
        onMediaDeviceFailure={(failure) => setError(failure ? `A media device failed: ${failure}` : "A camera or microphone could not be started.")}
        serverUrl={connection.serverUrl}
        token={connection.token}
        video={choices.videoEnabled}
      >
        <MeetingExperience meetingId={meetingId} meetingTitle={meetingTitle} isHost={isHost} canModerate={canModerate} ending={ending} onEndMeeting={endMeeting} onLeave={leaveMeeting} onReliabilityEvent={recordAttendance}/>
      </LiveKitRoom>
    </main>
  );
}
