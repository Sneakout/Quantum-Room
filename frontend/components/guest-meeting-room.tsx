"use client";
import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { LiveKitRoom, PreJoin, type LocalUserChoices } from "@livekit/components-react";
import { DisconnectReason } from "livekit-client";
import "@livekit/components-styles";
import { MeetingExperience } from "@/components/meeting-experience";

type Connection = { token?: string; serverUrl?: string; participantName?: string; guestToken?: string; meetingId?: string; waiting?: boolean; error?: string };
const subscribe = () => () => {};
const mediaAvailable = () => typeof window !== "undefined" && window.isSecureContext && typeof navigator.mediaDevices?.getUserMedia === "function";

export function GuestMeetingRoom({ inviteId, meetingTitle, meetingCode, requirePasscode }: { inviteId: string; meetingTitle: string; meetingCode:string; requirePasscode:boolean }) {
  const canCapture = useSyncExternalStore(subscribe, mediaAvailable, () => false);
  const [choices, setChoices] = useState<LocalUserChoices | null>(null);
  const [connection, setConnection] = useState<Connection | null>(null);
  const [guestToken, setGuestToken] = useState("");
  const [consented, setConsented] = useState(false);
  const [recordingConsented, setRecordingConsented] = useState(false);
  const [passcode,setPasscode]=useState("");
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState("");
  const [joining, setJoining] = useState(false);
  const connectionId = useRef(crypto.randomUUID());
  const transcriptHeaders = useMemo(() => guestToken ? { "X-Guest-Token": guestToken, "X-Guest-Invite": inviteId } : undefined, [guestToken, inviteId]);

  const attendance = useCallback(async (eventType: "joined" | "left" | "reconnected", metadata?: Record<string,string>) => {
    if (!guestToken) return;
    const body = JSON.stringify({ action: "attendance", guestToken, eventType, connectionId: connectionId.current, metadata });
    if (eventType === "left") { navigator.sendBeacon(`/api/guest-meetings/${inviteId}`, new Blob([body], { type: "application/json" })); return; }
    await fetch(`/api/guest-meetings/${inviteId}`, { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true });
  }, [guestToken, inviteId]);

  async function requestConnection(values: LocalUserChoices, token?: string) {
    const response = await fetch(`/api/guest-meetings/${inviteId}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "join", guestToken: token || undefined, name: token ? undefined : values.username, transcriptionConsent: token ? undefined : consented, recordingConsent: token ? undefined : recordingConsented, passcode: token ? undefined : passcode, policyVersion: "guest-v1" }) });
    const result = await response.json() as Connection;
    if (result.guestToken) setGuestToken(result.guestToken);
    if (response.status === 202 && result.waiting) {
      setWaiting(true); setJoining(false);
      window.setTimeout(() => requestConnection(values, result.guestToken || token).catch(() => undefined), 3000);
      return;
    }
    if (!response.ok || !result.token || !result.serverUrl) { setWaiting(false); setJoining(false); setError(result.error || "The meeting could not be opened."); return; }
    setWaiting(false); setConnection(result); setChoices(values); setJoining(false);
  }

  async function join(values: LocalUserChoices) {
    if (requirePasscode && !passcode.trim()) { setError("Enter the meeting passcode to continue."); return; }
    if (!consented) { setError("Please accept the transcription notice before joining."); return; }
    setError(""); setJoining(true); await requestConnection(values);
  }

  if (!choices || !connection?.token || !connection.serverUrl) return <main className="prejoin-shell guest-prejoin" data-lk-theme="default"><header className="room-brand"><span className="brand-mark">Q</span><div><strong>{meetingTitle}</strong><span>Meeting ID · {meetingCode}</span></div></header>{waiting ? <section className="guest-waiting"><span className="waiting-orbit"><i/><i/><i/></span><h1>The host knows you’re here.</h1><p>Keep this page open. You’ll enter automatically when admitted.</p><button onClick={()=>window.location.reload()} type="button">Leave waiting room</button></section> : <section className="prejoin-card"><div className="guest-invite-heading"><span>Guest invitation</span><h1>Join the conversation.</h1><p>No Quantum Room account is required. Your access ends with this meeting.</p></div>{requirePasscode?<label className="guest-passcode"><span>Meeting passcode</span><input value={passcode} onChange={event=>setPasscode(event.target.value.toUpperCase())} placeholder="ABCD-12" autoComplete="one-time-code" required/></label>:null}{!canCapture&&<div className="media-security-notice" role="alert"><span>!</span><div><strong>Camera and microphone need a secure address</strong><p>Use localhost on this computer or an HTTPS address on another device.</p></div></div>}<label className="consent-checkbox"><input checked={consented} onChange={event=>setConsented(event.target.checked)} type="checkbox"/><span>I consent to live transcription. Authorized organization members may review the meeting record.</span></label><label className="consent-checkbox"><input checked={recordingConsented} onChange={event=>setRecordingConsented(event.target.checked)} type="checkbox"/><span>I consent to audio, video and screen-share recording if the host records this meeting.</span></label>{error&&<p className="form-error">{error}</p>}{joining?<p className="guest-joining"><span className="loading-ring"/>Requesting entry…</p>:canCapture?<PreJoin defaults={{ username:"",videoEnabled:true,audioEnabled:true }} joinLabel={`Ask to join ${meetingTitle}`} onSubmit={join} persistUserChoices/>:null}</section>}</main>;

  return <main className="live-room" data-lk-theme="default"><LiveKitRoom audio={choices.audioEnabled} connect connectOptions={{maxRetries:5}} serverUrl={connection.serverUrl} token={connection.token} video={choices.videoEnabled} onConnected={()=>attendance("joined",{source:"guest_livekit"}).catch(()=>undefined)} onDisconnected={(reason)=>{attendance("left",{reason:String(reason??"unknown")}).catch(()=>undefined);setConnection(null);setChoices(null);setError(reason===DisconnectReason.ROOM_DELETED?"The host ended the meeting for everyone.":"You left the meeting. You can request entry again.")}} onError={cause=>setError(cause.message)}><MeetingExperience meetingId={connection.meetingId || ""} meetingTitle={meetingTitle} isHost={false} canModerate={false} guestMode guestTranscriptHeaders={transcriptHeaders} ending={false} onEndMeeting={()=>undefined} onLeave={()=>{attendance("left",{reason:"guest_left"}).finally(()=>{setConnection(null);setChoices(null)})}} onReliabilityEvent={attendance}/></LiveKitRoom></main>;
}
