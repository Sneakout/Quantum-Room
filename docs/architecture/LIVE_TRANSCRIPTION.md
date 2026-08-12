# Live Transcription Architecture

Status: Implemented; requires OpenAI API credentials for runtime transcription

## Product Behavior

Each authorized participant transcribes their own microphone stream. This gives
the platform a reliable speaker identity without guessing who spoke in a mixed
meeting audio track.

```text
Authorized participant microphone
        ↓
Seven-second standalone audio chunk
        ↓
Authenticated Quantum Room endpoint
        ↓
Meeting, organization, invitation, and consent authorization
        ↓
OpenAI speech-to-text model
        ↓
Idempotent speaker-attributed transcript segment
        ↓
All authorized participants poll and display the shared transcript
```

## Why Participant-Level Capture

- Speaker identity comes from the authenticated session.
- One participant's failure does not stop all transcription.
- Audio is not mixed before transcription.
- Duplicate chunks can be rejected per participant.
- Transcript segments retain organization and meeting ownership.

## Persistence

Each transcript segment stores:

- Organization
- Meeting
- Speaker user
- Client chunk ID
- Sequence number
- Start and end timestamps
- Confirmed text
- Language
- Provider and model
- Final status
- Creation and update timestamps

The unique meeting, speaker, and client-chunk constraint makes retries
idempotent.

## Failure Handling

- Chunks are limited to 8 MB.
- Provider requests time out after 45 seconds.
- Provider failures are recorded separately from transcript truth.
- A failed chunk does not create an empty transcript segment.
- The UI reports waiting, listening, processing, or degraded state.
- Other participants continue transcribing if one participant fails.

## Privacy and Security

- The OpenAI API key remains server-side.
- Meeting access is checked against the database.
- Consent policy v1 must be active before audio is accepted.
- Transcript reads are organization-scoped.
- Audio chunks are forwarded for transcription and are not stored by Quantum
  Room in this implementation.

## Current Limitations

- English is the initial configured language.
- Segments are near-live, normally around seven seconds plus provider latency.
- Browser MediaRecorder support is required.
- Interrupted chunks are not persisted locally for offline retry.
- Transcript editing and correction history are not implemented yet.
- Post-meeting decision and action extraction is the next milestone.

