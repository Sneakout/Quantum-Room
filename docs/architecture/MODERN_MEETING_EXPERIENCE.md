# Modern meeting experience

Phase 3 replaces the generic conference stage with a Quantum Room layout and
interaction layer while retaining LiveKit for media transport.

## Layout behavior

- Grid mode responds to the number of visible camera tracks.
- Speaker mode focuses the current active speaker.
- A local pin overrides active-speaker focus for one participant.
- A host spotlight is broadcast to everyone over a reliable room data packet.
- Screen sharing always takes focus and keeps participant cameras in a filmstrip.
- Self-view, camera-off participants, mirroring, and fullscreen are local display
  preferences and do not change what other people see.

## Human interaction

Raised hands and presence status are participant attributes, so they survive
reconnection and are visible to participants who join later. Reactions are
short-lived reliable data packets. The host can lower all hands through the
server-authorized moderation API.

## Media processing

Background blur and the built-in virtual background presets use
`@livekit/track-processors`. Unsupported browsers receive a friendly error and
continue with the unprocessed camera. Camera resolution changes restart only the
local camera track. Noise suppression, echo cancellation, automatic gain, and
original-audio mode use browser WebRTC audio constraints.

## Shared versus local state

Shared: spotlight, hands, reactions, presence, speaking state.

Local: layout mode, pin, fullscreen, mirror, hidden self/camera-off tiles,
background effect, camera resolution, and audio processing preferences.
