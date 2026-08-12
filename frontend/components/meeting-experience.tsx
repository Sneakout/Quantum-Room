"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  RoomAudioRenderer,
  useConnectionQualityIndicator,
  useConnectionState,
  useLocalParticipant,
  useParticipants,
  useRoomContext,
} from "@livekit/components-react";
import { ConnectionQuality, ConnectionState, RoomEvent } from "livekit-client";
import { LiveTranscript, type TranscriptSegment } from "@/components/live-transcript";
import { ModernMeetingStage, applyAudioProcessing, applyCameraResolution, useRoomInteractions, type LayoutMode, type MediaPreferences } from "@/components/modern-meeting-stage";
import { CollaborationPanel, PersistentChat } from "@/components/meeting-collaboration";
import { RecordingControl } from "@/components/meeting-governance";
import { LiveIntelligencePanel } from "@/components/live-intelligence-panel";

type Panel = "intelligence" | "chat" | "participants" | "collaborate" | "settings" | null;
type ModerationState = { settings: { waitingRoomEnabled: boolean; isLocked: boolean; screenSharing: "everyone" | "host_only"; participantMicrophonesEnabled: boolean }; pending: Array<{ userId: string; name: string; email: string; requestedAt: string; guest?: boolean }>; guestAccess?:{enabled:boolean;url:string;meetingCode:string;requirePasscode:boolean;passcode:string|null;invitationText:string} };

type MeetingExperienceProps = {
  meetingId: string;
  meetingTitle: string;
  isHost: boolean;
  canModerate: boolean;
  guestMode?: boolean;
  guestTranscriptHeaders?: Record<string, string>;
  ending: boolean;
  onEndMeeting: () => void;
  onLeave: () => void;
  onReliabilityEvent: (eventType: "reconnected", metadata?: Record<string, string>) => void;
};

export function MeetingExperience({ meetingId, meetingTitle, isHost, canModerate, guestMode=false, guestTranscriptHeaders, ending, onEndMeeting, onLeave, onReliabilityEvent }: MeetingExperienceProps) {
  const room = useRoomContext();
  const connectionState = useConnectionState();
  const participants = useParticipants();
  const { localParticipant, isMicrophoneEnabled, isCameraEnabled, isScreenShareEnabled, lastMicrophoneError, lastCameraError } = useLocalParticipant();
  const { quality } = useConnectionQualityIndicator({ participant: localParticipant });
  const [panel, setPanel] = useState<Panel>(guestMode ? null : "intelligence");
  const [mediaError, setMediaError] = useState("");
  const [moderation, setModeration] = useState<ModerationState | null>(null);
  const [moderationBusy, setModerationBusy] = useState("");
  const [lateJoin, setLateJoin] = useState("");
  const [handNotice, setHandNotice] = useState("");
  const [layout, setLayout] = useState<LayoutMode>("grid");
  const [preferences, setPreferences] = useState<MediaPreferences>({ mirror:true,hideSelf:false,hideNoVideo:false,blur:false,background:"none",noiseSuppression:true,echoCancellation:true,originalAudio:false,resolution:"720" });
  const interactions = useRoomInteractions();
  const [transcript,setTranscript]=useState<TranscriptSegment[]>([]);
  const [chatUnread,setChatUnread]=useState(0);
  const [captions,setCaptions]=useState(true);
  const [captionSize,setCaptionSize]=useState<"small"|"medium"|"large">("medium");
  const [captionLanguage,setCaptionLanguage]=useState("en");
  const [highContrast,setHighContrast]=useState(false);
  const [reduceMotion,setReduceMotion]=useState(false);
  const receiveSegments=useCallback((segments:TranscriptSegment[])=>setTranscript(segments),[]);
  const receiveUnread=useCallback((count:number)=>setChatUnread(count),[]);

  useEffect(() => {
    const onReconnected = () => onReliabilityEvent("reconnected", { source: "livekit" });
    const onMediaError = (error: Error) => setMediaError(friendlyMediaError(error));
    room.on(RoomEvent.Reconnected, onReconnected);
    room.on(RoomEvent.MediaDevicesError, onMediaError);
    return () => { room.off(RoomEvent.Reconnected, onReconnected); room.off(RoomEvent.MediaDevicesError, onMediaError); };
  }, [onReliabilityEvent, room]);

  useEffect(() => {
    const changed = (attributes: Record<string,string>, participant: ParticipantLike) => {
      if (attributes.handRaised === "true" && participant.identity !== localParticipant.identity) setHandNotice(`${participant.name ?? "A participant"} raised a hand.`);
    };
    room.on(RoomEvent.ParticipantAttributesChanged, changed);
    return () => { room.off(RoomEvent.ParticipantAttributesChanged, changed); };
  }, [localParticipant.identity, room]);

  useEffect(() => {
    if (!canModerate) return;
    let active = true;
    let previousPending = 0;
    async function refresh() {
      const response = await fetch(`/api/meetings/${meetingId}/moderation`);
      if (!response.ok || !active) return;
      const result = await response.json() as ModerationState;
      if (result.pending.length > previousPending && previousPending >= 0) setLateJoin(`${result.pending.at(-1)?.name ?? "A participant"} is waiting to join.`);
      previousPending = result.pending.length;
      setModeration(result);
    }
    refresh().catch(() => undefined);
    const timer = window.setInterval(() => refresh().catch(() => undefined), 3000);
    return () => { active = false; window.clearInterval(timer); };
  }, [canModerate, meetingId]);

  useEffect(()=>{const key=(event:KeyboardEvent)=>{if(event.target instanceof HTMLInputElement||event.target instanceof HTMLTextAreaElement||event.target instanceof HTMLSelectElement)return;if(event.key.toLowerCase()==="m")localParticipant.setMicrophoneEnabled(!localParticipant.isMicrophoneEnabled);if(event.key.toLowerCase()==="v")localParticipant.setCameraEnabled(!localParticipant.isCameraEnabled);if(event.key.toLowerCase()==="c"&&!guestMode)setPanel(current=>current==="chat"?null:"chat");if(event.key.toLowerCase()==="p")setPanel(current=>current==="participants"?null:"participants");if(event.key.toLowerCase()==="h")interactions.toggleHand();if(event.key.toLowerCase()==="f"){if(document.fullscreenElement)document.exitFullscreen();else document.documentElement.requestFullscreen()}};window.addEventListener("keydown",key);return()=>window.removeEventListener("keydown",key)},[guestMode,interactions,localParticipant]);

  const elapsedLabel = useElapsedTime();
  const activeMediaError = mediaError || (lastMicrophoneError ? friendlyMediaError(lastMicrophoneError) : "") || (lastCameraError ? friendlyMediaError(lastCameraError) : "");
  const unread = panel === "chat" ? 0 : chatUnread;
  const connectionLabel = connectionState === ConnectionState.Reconnecting ? "Connection interrupted" : connectionState === ConnectionState.Connected ? qualityLabel(quality) : "Connecting";

  async function toggleMedia(kind: "microphone" | "camera" | "screen") {
    setMediaError("");
    try {
      if (kind === "microphone") await localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled);
      if (kind === "camera") await localParticipant.setCameraEnabled(!isCameraEnabled);
      if (kind === "screen") await localParticipant.setScreenShareEnabled(!isScreenShareEnabled);
    } catch (error) {
      setMediaError(friendlyMediaError(error));
    }
  }

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch { setMediaError("Fullscreen could not be opened by this browser."); }
  }

  async function moderate(action: Record<string, unknown>, key: string) {
    setModerationBusy(key); setMediaError("");
    const response = await fetch(`/api/meetings/${meetingId}/moderation`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(action) });
    const result = await response.json() as { error?: string };
    if (!response.ok) setMediaError(result.error ?? "That host control could not be applied.");
    const refreshed = await fetch(`/api/meetings/${meetingId}/moderation`);
    if (refreshed.ok) setModeration(await refreshed.json());
    setModerationBusy("");
  }

  async function updatePreference(values: Partial<MediaPreferences>) {
    const next={...preferences,...values}; setPreferences(next);
    try { if(values.resolution)await applyCameraResolution(localParticipant,next.resolution); if(values.noiseSuppression!==undefined||values.echoCancellation!==undefined||values.originalAudio!==undefined)await applyAudioProcessing(localParticipant,next); }
    catch(error){setMediaError(friendlyMediaError(error))}
  }

  return (
    <div className={`${highContrast?"meeting-high-contrast":""} ${reduceMotion?"meeting-reduce-motion":""}`}>
      <LiveTranscript meetingId={meetingId} display={false} language={captionLanguage} onSegments={receiveSegments} requestHeaders={guestTranscriptHeaders}/>
      <header className="live-room-header">
        <div className="room-title"><span className="brand-mark">Q</span><div><strong>{meetingTitle}</strong><span><i /> Live · {elapsedLabel}</span></div></div>
        <div className={`connection-badge ${connectionState === ConnectionState.Reconnecting ? "interrupted" : ""}`}><span className={`quality-bars ${quality.toLowerCase()}`}><i/><i/><i/></span>{connectionLabel}</div>
        {!guestMode?<RecordingControl meetingId={meetingId} canModerate={canModerate}/>:null}
        <button className="fullscreen-button" onClick={toggleFullscreen} type="button" aria-label="Toggle fullscreen">⛶</button>
        {isHost ? <button className="end-meeting-button" disabled={ending} onClick={onEndMeeting} type="button">{ending ? "Ending…" : "End for everyone"}</button> : null}
      </header>

      {connectionState === ConnectionState.Reconnecting ? <div className="reconnect-banner"><span className="loading-ring"/><div><strong>Connection interrupted</strong><p>Hold on—Quantum Room is reconnecting you automatically.</p></div></div> : null}
      {activeMediaError ? <div className="in-room-error" role="alert"><span>!</span><p>{activeMediaError}</p><button onClick={() => setMediaError("")} type="button">Dismiss</button></div> : null}
      {lateJoin ? <div className="late-join-toast"><span>○</span><p>{lateJoin}</p><button onClick={() => { setPanel("participants"); setLateJoin(""); }} type="button">Review</button><button aria-label="Dismiss" onClick={() => setLateJoin("")} type="button">×</button></div> : null}
      {handNotice ? <div className="hand-notice"><span>✋</span><p>{handNotice}</p><button onClick={()=>{setPanel("participants");setHandNotice("")}} type="button">View queue</button><button aria-label="Dismiss" onClick={()=>setHandNotice("")} type="button">×</button></div> : null}
      <div className="reaction-layer" aria-live="polite">{interactions.reactions.map(item=><div key={item.id}><span>{item.emoji}</span><small>{item.name}</small></div>)}</div>
      {captions&&transcript.length?<div className={`caption-overlay ${captionSize}`} role="status" aria-live="polite"><strong>{transcript.at(-1)?.speakerName}</strong><span>{transcript.at(-1)?.text}</span></div>:null}

      <div className={`meeting-workspace ${panel ? "panel-open" : ""}`}>
        <section className="conference-stage"><div className="layout-switcher"><button className={layout==="grid"?"active":""} onClick={()=>setLayout("grid")} type="button">Grid</button><button className={layout==="speaker"?"active":""} onClick={()=>setLayout("speaker")} type="button">Speaker</button></div><ModernMeetingStage isHost={canModerate} layout={layout} preferences={preferences} spotlight={interactions.spotlight} onSpotlight={interactions.shareSpotlight} onError={setMediaError}/><RoomAudioRenderer/></section>
        {panel ? <aside className="intelligence-panel">
          <div className="intelligence-tabs">
            {!guestMode?<button className={panel === "intelligence" ? "active" : ""} onClick={() => setPanel("intelligence")} type="button">Intelligence</button>:null}
            {!guestMode?<button className={panel === "chat" ? "active" : ""} onClick={() => setPanel("chat")} type="button">Chat</button>:null}
            <button className={panel === "participants" ? "active" : ""} onClick={() => setPanel("participants")} type="button">People · {participants.length}</button>
            <button className={panel === "settings" ? "active" : ""} onClick={() => setPanel("settings")} type="button">Settings</button>
            {!guestMode?<button className={panel === "collaborate" ? "active" : ""} onClick={() => setPanel("collaborate")} type="button">Work</button>:null}
            <button className="close-panel" aria-label="Close side panel" onClick={() => setPanel(null)} type="button">×</button>
          </div>
          {panel === "intelligence"&&!guestMode ? <LiveIntelligencePanel meetingId={meetingId}/> : null}
          {panel === "participants" ? <ParticipantsPanel participants={participants} localIdentity={localParticipant.identity} canModerate={canModerate} guestMode={guestMode} moderation={moderation} busy={moderationBusy} handQueue={interactions.handQueue} onModerate={moderate}/> : null}
          {panel === "settings" ? <><AccessibilitySettings captions={captions} captionSize={captionSize} captionLanguage={captionLanguage} highContrast={highContrast} reduceMotion={reduceMotion} onChange={(values)=>{if(values.captions!==undefined)setCaptions(values.captions);if(values.captionSize)setCaptionSize(values.captionSize);if(values.captionLanguage)setCaptionLanguage(values.captionLanguage);if(values.highContrast!==undefined)setHighContrast(values.highContrast);if(values.reduceMotion!==undefined)setReduceMotion(values.reduceMotion)}}/><MediaSettings preferences={preferences} status={interactions.status} onPreference={updatePreference} onStatus={interactions.setStatus}/></> : null}
          {panel === "chat"&&!guestMode ? <PersistentChat meetingId={meetingId} members={participants.map(p=>({id:p.identity,name:p.name||p.identity}))} canModerate={canModerate} onUnread={receiveUnread}/> : null}
          {panel === "collaborate"&&!guestMode ? <CollaborationPanel meetingId={meetingId}/> : null}
        </aside> : null}
      </div>

      <nav className="quantum-control-bar" aria-label="Meeting controls">
        <button className={!isMicrophoneEnabled ? "off" : ""} onClick={() => toggleMedia("microphone")} type="button"><i>{isMicrophoneEnabled ? "◉" : "⊘"}</i><span>{isMicrophoneEnabled ? "Mute" : "Unmute"}</span></button>
        <button className={!isCameraEnabled ? "off" : ""} onClick={() => toggleMedia("camera")} type="button"><i>{isCameraEnabled ? "▣" : "▢"}</i><span>{isCameraEnabled ? "Stop video" : "Start video"}</span></button>
        <button className={isScreenShareEnabled ? "active" : ""} onClick={() => toggleMedia("screen")} type="button"><i>↥</i><span>{isScreenShareEnabled ? "Stop sharing" : "Share screen"}</span></button>
        {!guestMode?<button className={panel === "chat" ? "active" : ""} onClick={() => setPanel(panel === "chat" ? null : "chat")} type="button"><i>□</i><span>Chat</span>{unread ? <b>{unread}</b> : null}</button>:null}
        <button className={panel === "participants" ? "active" : ""} onClick={() => setPanel(panel === "participants" ? null : "participants")} type="button"><i>◎</i><span>People</span><small>{participants.length}</small></button>
        <button className={interactions.handRaised ? "active hand-control" : "hand-control"} onClick={interactions.toggleHand} type="button"><i>✋</i><span>{interactions.handRaised?"Lower hand":"Raise hand"}</span></button>
        <details className="reaction-picker"><summary><i>☺</i><span>React</span></summary><div>{["👍","👏","❤️","😂","🎉"].map(emoji=><button onClick={()=>interactions.react(emoji)} type="button" key={emoji}>{emoji}</button>)}</div></details>
        {!guestMode?<button className={panel === "intelligence" ? "active intelligence" : "intelligence"} onClick={() => setPanel(panel === "intelligence" ? null : "intelligence")} type="button"><i>✦</i><span>Intelligence</span></button>:null}
        <button className={panel === "settings" ? "active" : ""} onClick={() => setPanel(panel === "settings" ? null : "settings")} type="button"><i>⚙</i><span>Settings</span></button>
        {!guestMode?<button className={panel === "collaborate" ? "active" : ""} onClick={() => setPanel(panel === "collaborate" ? null : "collaborate")} type="button"><i>✎</i><span>Work</span></button>:null}
        <button className="leave-control" onClick={onLeave} type="button"><i>↗</i><span>Leave</span></button>
      </nav>
    </div>
  );
}

type ParticipantLike = ReturnType<typeof useParticipants>[number];
function ParticipantsPanel({ participants, localIdentity, canModerate, guestMode, moderation, busy, handQueue, onModerate }: { participants: ParticipantLike[]; localIdentity: string; canModerate: boolean; guestMode:boolean; moderation: ModerationState | null; busy: string; handQueue: ParticipantLike[]; onModerate: (action: Record<string, unknown>, key: string) => Promise<void> }) {
  const [search, setSearch] = useState("");
  const [copied, setCopied] = useState(false);
  const sorted = useMemo(() => [...participants].sort((a,b) => Number(b.isSpeaking) - Number(a.isSpeaking)), [participants]);
  const filtered = sorted.filter((participant) => (participant.name || participant.identity).toLowerCase().includes(search.toLowerCase()));
  async function copyInvite(){await navigator.clipboard.writeText(moderation?.guestAccess?.invitationText||moderation?.guestAccess?.url||window.location.href);setCopied(true);window.setTimeout(()=>setCopied(false),1800)}
  return <section className="participant-panel">
    <div className="participant-summary"><strong>{participants.length} in the room</strong><p>{guestMode?"Guest access is limited to this live meeting.":"Invited members and host-admitted guests can enter."}</p><div><input value={search} onChange={(event)=>setSearch(event.target.value)} placeholder="Search people" aria-label="Search participants"/>{!guestMode?<button onClick={copyInvite} type="button">{copied ? "Invitation copied" : "Copy invitation"}</button>:null}</div></div>
    {canModerate && moderation?.pending.length ? <section className="waiting-list"><div><strong>{moderation.pending.length} waiting</strong><button disabled={!!busy} onClick={()=>onModerate({action:"admit_all"},"admit-all")} type="button">Admit all</button></div>{moderation.pending.map((request)=><article key={request.userId}><span>{initials(request.name)}</span><div><strong>{request.name}</strong><small>{request.email}</small></div><div><button disabled={!!busy} onClick={()=>onModerate({action:"admit",userId:request.userId},request.userId)} type="button">Admit</button><button disabled={!!busy} onClick={()=>onModerate({action:"reject",userId:request.userId},request.userId)} type="button">Reject</button></div></article>)}</section> : null}
    {canModerate && moderation ? <section className="host-controls"><div className="host-controls-title"><strong>Room controls</strong><button disabled={!!busy} onClick={()=>onModerate({action:"mute_all"},"mute-all")} type="button">Mute everyone</button></div>{moderation.guestAccess?<><div className="meeting-invite-credentials"><span><small>Meeting ID</small><b>{moderation.guestAccess.meetingCode}</b></span><span><small>Passcode</small><b>{moderation.guestAccess.passcode??"Not required"}</b></span><button onClick={copyInvite} type="button">Copy invitation</button></div><label><span><b>Anyone with the link</b><small>Guests still wait for host admission</small></span><input type="checkbox" checked={moderation.guestAccess.enabled} onChange={(event)=>onModerate({action:"set_guest_access",value:event.target.checked},"guests")}/></label><label><span><b>Require passcode</b><small>Guests enter it before requesting admission</small></span><input type="checkbox" checked={moderation.guestAccess.requirePasscode} onChange={(event)=>onModerate({action:"set_passcode_requirement",value:event.target.checked},"passcode")}/></label>{moderation.guestAccess.requirePasscode?<button className="regenerate-passcode" disabled={!!busy} onClick={()=>onModerate({action:"regenerate_passcode"},"regenerate-passcode")} type="button">Generate a new passcode</button>:null}</>:null}<label><span><b>Lock meeting</b><small>Prevent new participants from entering</small></span><input type="checkbox" checked={moderation.settings.isLocked} onChange={(event)=>onModerate({action:"set_lock",value:event.target.checked},"lock")}/></label><label><span><b>Participant microphones</b><small>Allow participants to unmute themselves</small></span><input type="checkbox" checked={moderation.settings.participantMicrophonesEnabled} onChange={(event)=>onModerate({action:"set_microphones",value:event.target.checked},"microphones")}/></label><label><span><b>Screen sharing</b><small>{moderation.settings.screenSharing === "everyone" ? "Everyone can share" : "Hosts and co-hosts only"}</small></span><input type="checkbox" checked={moderation.settings.screenSharing === "everyone"} onChange={(event)=>onModerate({action:"set_screen_sharing",value:event.target.checked?"everyone":"host_only"},"sharing")}/></label></section> : null}
    {handQueue.length?<section className="speaking-queue"><div><strong>Speaking queue · {handQueue.length}</strong>{canModerate?<button onClick={()=>onModerate({action:"lower_all_hands"},"hands")} type="button">Lower all</button>:null}</div>{handQueue.map((participant,index)=><p key={participant.identity}><b>{index+1}</b>{participant.name??participant.identity}</p>)}</section>:null}
    <div className="connected-people">{filtered.map((participant) => { const role=participantRole(participant); const self=participant.identity===localIdentity; const status=participant.attributes.status; return <article key={participant.identity} className={participant.isSpeaking ? "speaking" : ""}><span>{initials(participant.name || participant.identity)}</span><div><strong>{participant.name || participant.identity}{self ? " (You)" : ""}</strong><small>{role} · {status&&status!=="available"?status:participant.isSpeaking ? "Speaking" : "Connected"}</small></div><div className="participant-media" aria-label="Participant media status"><i className={participant.isMicrophoneEnabled ? "on" : ""}>●</i><i className={participant.isCameraEnabled ? "on" : ""}>■</i></div>{canModerate&&!self&&["participant","guest"].includes(role)?<details className="participant-menu"><summary>•••</summary><button disabled={!!busy} onClick={()=>onModerate({action:"mute",userId:participant.identity},`mute-${participant.identity}`)} type="button">Mute</button>{role==="participant"?<button disabled={!!busy} onClick={()=>onModerate({action:"promote",userId:participant.identity},`promote-${participant.identity}`)} type="button">Make co-host</button>:null}<button className="danger" disabled={!!busy} onClick={()=>onModerate({action:"remove",userId:participant.identity},`remove-${participant.identity}`)} type="button">Remove</button></details>:null}</article>})}</div>
  </section>;
}

function MediaSettings({preferences,status,onPreference,onStatus}:{preferences:MediaPreferences;status:string;onPreference:(values:Partial<MediaPreferences>)=>Promise<void>;onStatus:(status:string)=>Promise<void>}){return <section className="media-settings"><div><span className="panel-section-title">Presence</span><select value={status} onChange={event=>onStatus(event.target.value)}><option value="available">Available</option><option value="away">Away</option><option value="busy">Do not disturb</option></select></div><div><span className="panel-section-title">Video</span><label><span>Mirror self-view<small>Only changes your own display</small></span><input type="checkbox" checked={preferences.mirror} onChange={event=>onPreference({mirror:event.target.checked})}/></label><label><span>Hide self-view</span><input type="checkbox" checked={preferences.hideSelf} onChange={event=>onPreference({hideSelf:event.target.checked})}/></label><label><span>Hide cameras that are off</span><input type="checkbox" checked={preferences.hideNoVideo} onChange={event=>onPreference({hideNoVideo:event.target.checked})}/></label><label><span>Background blur</span><input type="checkbox" checked={preferences.blur} onChange={event=>onPreference({blur:event.target.checked,background:"none"})}/></label><label><span>Virtual background</span><select value={preferences.background} onChange={event=>onPreference({background:event.target.value as MediaPreferences["background"],blur:false})}><option value="none">None</option><option value="dawn">Dawn studio</option><option value="forest">Forest room</option></select></label><label><span>Camera quality</span><select value={preferences.resolution} onChange={event=>onPreference({resolution:event.target.value as MediaPreferences["resolution"]})}><option value="360">Data saver · 360p</option><option value="720">Balanced · 720p</option><option value="1080">High definition · 1080p</option></select></label></div><div><span className="panel-section-title">Audio</span><label><span>Noise suppression</span><input disabled={preferences.originalAudio} type="checkbox" checked={preferences.noiseSuppression} onChange={event=>onPreference({noiseSuppression:event.target.checked})}/></label><label><span>Echo cancellation</span><input disabled={preferences.originalAudio} type="checkbox" checked={preferences.echoCancellation} onChange={event=>onPreference({echoCancellation:event.target.checked})}/></label><label><span>Original audio<small>Disables voice processing for music</small></span><input type="checkbox" checked={preferences.originalAudio} onChange={event=>onPreference({originalAudio:event.target.checked})}/></label></div></section>}

function useElapsedTime() { const [seconds,setSeconds]=useState(0); useEffect(()=>{const timer=window.setInterval(()=>setSeconds(value=>value+1),1000);return()=>window.clearInterval(timer)},[]); return `${String(Math.floor(seconds/60)).padStart(2,"0")}:${String(seconds%60).padStart(2,"0")}`; }
function initials(value:string){return value.split(/\s+/).map(part=>part[0]).join("").slice(0,2).toUpperCase()}
function participantRole(participant: ParticipantLike){if(participant.attributes?.role)return participant.attributes.role;try{return JSON.parse(participant.metadata||"{}").role||"participant"}catch{return"participant"}}
function qualityLabel(quality:ConnectionQuality){if(quality===ConnectionQuality.Excellent)return"Strong connection";if(quality===ConnectionQuality.Good)return"Good connection";if(quality===ConnectionQuality.Poor)return"Weak connection";return"Checking connection"}
function friendlyMediaError(error:unknown){const name=error instanceof Error?error.name:"";if(name==="NotAllowedError")return"Camera or microphone access is blocked. Allow access in your browser’s site settings, then try again.";if(name==="NotFoundError")return"The selected camera or microphone is no longer available. Connect a device or choose another one.";if(name==="NotReadableError")return"Another application may be using this camera or microphone. Close it and try again.";return error instanceof Error&&error.message?`Media could not start: ${error.message}`:"Camera, microphone, or screen sharing could not start. Check your device and try again."}
function AccessibilitySettings({captions,captionSize,captionLanguage,highContrast,reduceMotion,onChange}:{captions:boolean;captionSize:"small"|"medium"|"large";captionLanguage:string;highContrast:boolean;reduceMotion:boolean;onChange:(v:{captions?:boolean;captionSize?:"small"|"medium"|"large";captionLanguage?:string;highContrast?:boolean;reduceMotion?:boolean})=>void}){return <section className="accessibility-settings"><span className="panel-section-title">Accessibility</span><label><span>Live captions</span><input type="checkbox" checked={captions} onChange={e=>onChange({captions:e.target.checked})}/></label><label><span>Caption size</span><select value={captionSize} onChange={e=>onChange({captionSize:e.target.value as typeof captionSize})}><option value="small">Small</option><option value="medium">Medium</option><option value="large">Large</option></select></label><label><span>Spoken language</span><select value={captionLanguage} onChange={e=>onChange({captionLanguage:e.target.value})}><option value="en">English</option><option value="es">Spanish</option><option value="fr">French</option><option value="de">German</option><option value="hi">Hindi</option><option value="ar">Arabic</option><option value="pt">Portuguese</option><option value="ja">Japanese</option><option value="ko">Korean</option><option value="zh">Chinese</option></select></label><label><span>High contrast</span><input type="checkbox" checked={highContrast} onChange={e=>onChange({highContrast:e.target.checked})}/></label><label><span>Reduce motion</span><input type="checkbox" checked={reduceMotion} onChange={e=>onChange({reduceMotion:e.target.checked})}/></label><small>Shortcuts: M mute · V video · C chat · P people · H hand · F fullscreen</small></section>}
