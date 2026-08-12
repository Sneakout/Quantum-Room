"use client";

import { useEffect, useState } from "react";
import { ParticipantTile, useLocalParticipant, useParticipants, useRoomContext, useTracks } from "@livekit/components-react";
import { BackgroundBlur, VirtualBackground, supportsBackgroundProcessors } from "@livekit/track-processors";
import { LocalVideoTrack, RoomEvent, Track, VideoPresets, type Participant } from "livekit-client";

export type LayoutMode = "grid" | "speaker";
export type MediaPreferences = { mirror: boolean; hideSelf: boolean; hideNoVideo: boolean; blur: boolean; background: "none" | "dawn" | "forest"; noiseSuppression: boolean; echoCancellation: boolean; originalAudio: boolean; resolution: "360" | "720" | "1080" };

export function ModernMeetingStage({ isHost, layout, preferences, spotlight, onSpotlight, onError }: { isHost: boolean; layout: LayoutMode; preferences: MediaPreferences; spotlight: string | null; onSpotlight: (identity: string | null) => void; onError: (message: string) => void }) {
  const participants = useParticipants();
  const { localParticipant, cameraTrack } = useLocalParticipant();
  const tracks = useTracks([{ source: Track.Source.Camera, withPlaceholder: true }, { source: Track.Source.ScreenShare, withPlaceholder: false }]);
  const [pin, setPin] = useState<string | null>(null);
  const [fullscreenIdentity, setFullscreenIdentity] = useState<string | null>(null);
  const screenShare = tracks.find((ref) => ref.source === Track.Source.ScreenShare);
  const activeSpeaker = participants.find((participant) => participant.isSpeaking);
  const focusIdentity = screenShare?.participant.identity ?? spotlight ?? pin ?? (layout === "speaker" ? activeSpeaker?.identity : null);
  const focusTrack = focusIdentity ? tracks.find((ref) => ref.participant.identity === focusIdentity && (screenShare ? ref.source === Track.Source.ScreenShare : ref.source === Track.Source.Camera)) : undefined;
  const visibleTracks = tracks.filter((ref) => (!preferences.hideSelf || ref.participant.identity !== localParticipant.identity) && (!preferences.hideNoVideo || ref.publication) && (!focusTrack || ref !== focusTrack));

  useEffect(() => {
    const videoTrack = cameraTrack?.track;
    if (!(videoTrack instanceof LocalVideoTrack)) return;
    const activeTrack = videoTrack;
    let cancelled = false;
    async function apply() {
      try {
        await activeTrack.stopProcessor();
        if (cancelled || !preferences.blur && preferences.background === "none") return;
        if (!supportsBackgroundProcessors()) throw new Error("Background effects are not supported by this browser.");
        const processor = preferences.blur ? BackgroundBlur(12) : VirtualBackground(backgroundDataUrl(preferences.background));
        await activeTrack.setProcessor(processor);
      } catch (error) { if (!cancelled) onError(error instanceof Error ? error.message : "Background effect could not start."); }
    }
    apply();
    return () => { cancelled = true; };
  }, [cameraTrack?.track, onError, preferences.background, preferences.blur]);

  async function fullscreen(identity: string) {
    const tile = document.querySelector(`[data-identity="${CSS.escape(identity)}"]`);
    if (tile instanceof HTMLElement) { await tile.requestFullscreen(); setFullscreenIdentity(identity); }
  }

  function tile(ref: typeof tracks[number]) { const identity=ref.participant.identity; return <div className={`modern-tile ${identity===localParticipant.identity&&preferences.mirror?"mirror":""}`} data-identity={identity} key={`${identity}-${ref.source}`}><ParticipantTile trackRef={ref}/><div className="tile-actions"><button className={pin===identity?"active":""} onClick={()=>setPin(pin===identity?null:identity)} title="Pin participant" type="button">⌖</button>{isHost?<button className={spotlight===identity?"active":""} onClick={()=>onSpotlight(spotlight===identity?null:identity)} title="Spotlight for everyone" type="button">✦</button>:null}<button onClick={()=>fullscreen(identity)} title="Fullscreen participant" type="button">⛶</button></div>{participantBadge(ref.participant)}</div> }

  return <div className={`modern-stage ${focusTrack?"focus-mode":"grid-mode"} ${screenShare?"screen-share-mode":""}`}>
    {focusTrack ? <div className="focus-track">{tile(focusTrack)}<div className="focus-label">{screenShare ? `${focusTrack.participant.name ?? "Participant"} is sharing` : spotlight ? "Host spotlight" : pin ? "Pinned" : "Active speaker"}</div></div> : null}
    <div className="modern-grid" style={{ "--tile-count": Math.max(visibleTracks.length,1) } as React.CSSProperties}>{visibleTracks.map(tile)}</div>
    {fullscreenIdentity ? <button className="exit-fullscreen-helper" onClick={()=>document.exitFullscreen()} type="button">Exit fullscreen</button> : null}
  </div>;
}

export function useRoomInteractions() {
  const room=useRoomContext(); const participants=useParticipants(); const {localParticipant}=useLocalParticipant();
  const [reactions,setReactions]=useState<Array<{id:string;emoji:string;name:string}>>([]); const [spotlight,setSpotlight]=useState<string|null>(null);
  useEffect(()=>{const receive=(payload:Uint8Array,participant?:Participant,_kind?:unknown,topic?:string)=>{if(topic!=="quantum-interaction")return;try{const message=JSON.parse(new TextDecoder().decode(payload));if(message.type==="reaction"){const id=crypto.randomUUID();setReactions(current=>[...current,{id,emoji:message.emoji,name:participant?.name??"Participant"}]);window.setTimeout(()=>setReactions(current=>current.filter(item=>item.id!==id)),3000)}if(message.type==="spotlight"&&participant&&["host","cohost"].includes(roleFromParticipant(participant)))setSpotlight(message.identity||null)}catch{}};room.on(RoomEvent.DataReceived,receive);return()=>{room.off(RoomEvent.DataReceived,receive)}},[room]);
  async function broadcast(message:Record<string,unknown>){await localParticipant.publishData(new TextEncoder().encode(JSON.stringify(message)),{reliable:true,topic:"quantum-interaction"})}
  async function toggleHand(){await localParticipant.setAttributes({...localParticipant.attributes,handRaised:localParticipant.attributes.handRaised==="true"?"false":"true"})}
  async function setStatus(status:string){await localParticipant.setAttributes({...localParticipant.attributes,status})}
  async function react(emoji:string){const id=crypto.randomUUID();setReactions(current=>[...current,{id,emoji,name:localParticipant.name??"You"}]);window.setTimeout(()=>setReactions(current=>current.filter(item=>item.id!==id)),3000);await broadcast({type:"reaction",emoji})}
  async function shareSpotlight(identity:string|null){setSpotlight(identity);await broadcast({type:"spotlight",identity})}
  const handQueue=participants.filter(p=>p.attributes.handRaised==="true").sort((a,b)=>(a.joinedAt?.getTime()??0)-(b.joinedAt?.getTime()??0));
  return {reactions,spotlight,shareSpotlight,toggleHand,handRaised:localParticipant.attributes.handRaised==="true",setStatus,status:localParticipant.attributes.status??"available",react,handQueue};
}

export async function applyCameraResolution(localParticipant: ReturnType<typeof useLocalParticipant>["localParticipant"], value: MediaPreferences["resolution"]){const resolution=value==="360"?VideoPresets.h360.resolution:value==="1080"?VideoPresets.h1080.resolution:VideoPresets.h720.resolution;const enabled=localParticipant.isCameraEnabled;if(enabled)await localParticipant.setCameraEnabled(false);if(enabled)await localParticipant.setCameraEnabled(true,{resolution})}
export async function applyAudioProcessing(localParticipant: ReturnType<typeof useLocalParticipant>["localParticipant"], prefs: MediaPreferences){const enabled=localParticipant.isMicrophoneEnabled;if(enabled)await localParticipant.setMicrophoneEnabled(false);if(enabled)await localParticipant.setMicrophoneEnabled(true,{echoCancellation:prefs.originalAudio?false:prefs.echoCancellation,noiseSuppression:prefs.originalAudio?false:prefs.noiseSuppression,autoGainControl:!prefs.originalAudio})}
function participantBadge(participant:Participant){const hand=participant.attributes.handRaised==="true";const status=participant.attributes.status;return hand||status&&status!=="available"?<div className="participant-badges">{hand?<span>✋</span>:null}{status&&status!=="available"?<span>{status==="away"?"Away":"Busy"}</span>:null}</div>:null}
function roleFromParticipant(participant:Participant){if(participant.attributes.role)return participant.attributes.role;try{return JSON.parse(participant.metadata||"{}").role||"participant"}catch{return"participant"}}
function backgroundDataUrl(kind:MediaPreferences["background"]){const colors=kind==="dawn"?["#f09a76","#6a5ca8"]:["#163f34","#b8d96b"];return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><defs><linearGradient id="g"><stop stop-color="${colors[0]}"/><stop offset="1" stop-color="${colors[1]}"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><circle cx="960" cy="140" r="260" fill="white" opacity=".08"/></svg>`)}`}
