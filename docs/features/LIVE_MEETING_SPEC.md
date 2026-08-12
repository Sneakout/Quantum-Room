# Live Meeting Feature Specification

Version: 0.1  
Status: Draft

## 1. Objective

Allow authorized internal team members to hold a reliable live video meeting with visible, speaker-attributed real-time transcription.

## 2. Main Screens

### Meeting List

- Upcoming meetings
- Previous meetings
- Create meeting
- Processing and review status

### Create Meeting

- Title
- Description
- Date and time
- Participants
- Agenda
- Transcription notice

### Device Check

- Camera preview
- Microphone selection
- Speaker selection where supported
- Input-level indicator
- Camera and microphone permission status
- Consent notice
- Join button

### Live Meeting Room

- Participant video grid
- Active speaker
- Microphone control
- Camera control
- Screen-share control
- Participant panel
- Live-transcript panel
- Connection indicator
- Transcription indicator
- Leave button
- Host end-meeting control

### Processing Screen

- Transcript-finalization status
- Meeting-intelligence status
- Failure and retry state

### Meeting Record

- Overview
- Transcript
- Summary
- Decisions
- Action items
- Questions
- Risks
- Participants
- Audit history

## 3. Meeting States

```text
draft
→ scheduled
→ waiting
→ live
→ ending
→ processing
→ review_required
→ confirmed
→ archived
```

Failure states:

```text
join_failed
transcription_degraded
processing_failed
```

Failures must not silently change a meeting into a completed state.

## 4. Functional Requirements

### Joining

- Only authenticated organization members may join.
- The meeting link alone must not grant access.
- The system must check organization membership and invitation.
- The user must grant required device permissions.
- Consent must be recorded before media is sent.

### Video and Audio

- Participants can publish camera and microphone tracks.
- Participants can receive other participants' tracks.
- The interface reflects actual muted and camera states.
- A temporary reconnect must not create a duplicate participant.
- The host can remove a participant.

### Screen Sharing

- One participant can share a screen at a time in the first release.
- The current share is visible to everyone in the room.
- The sharer can stop sharing.
- The share stops when the participant disconnects.

### Live Transcript

- Transcript text appears while participants speak.
- Partial segments are visually different from final segments.
- Final segments include speaker, start time, end time, and text.
- Partial segments must not be treated as official evidence.
- Transcript order remains consistent after reconnection.
- The system marks uncertain speaker attribution.

### Host Controls

- Start the scheduled meeting
- End the meeting for everyone
- Pause or resume transcription
- Remove a participant
- See participant consent and connection status

### Meeting End

- Ending stops media publication and transcription.
- Final transcript segments are flushed before processing where possible.
- The platform generates draft intelligence asynchronously.
- The host is notified when review is ready.

## 5. Non-Functional Requirements

### Performance

- Meeting join p95 under 3 seconds after permissions are granted
- Live transcript delay p95 under 3 seconds under supported network conditions
- Control actions visibly update within 300 milliseconds locally

### Reliability

- Idempotent join and leave events
- Reconnect after temporary network loss
- No duplicated transcript segments
- Retryable post-meeting processing
- Visible degraded-transcription state

### Security

- Short-lived room credentials
- Server-side authorization before credential creation
- Encrypted media transport
- Encrypted stored transcript data
- Organization-scoped queries
- Audit events for host controls

### Accessibility

- Keyboard-accessible controls
- Clear focus states
- Text labels for icon controls
- Live transcript usable with assistive technology
- Status changes announced without overwhelming the user

## 6. Core Data Objects

### Meeting

- ID
- Organization ID
- Title
- Description
- Host ID
- Scheduled start
- Actual start
- Actual end
- Status
- Agenda
- Created and updated timestamps

### Meeting Participant

- Meeting ID
- User ID
- Role
- Invitation status
- Join and leave times
- Consent time
- Connection status

### Transcript Segment

- Meeting ID
- Speaker user ID when known
- Start time
- End time
- Text
- Is final
- Confidence
- Sequence number
- Provider reference

### Meeting Outcome

- Type
- Text
- Status
- Confidence
- Evidence segment IDs
- Created by AI or user
- Confirmed by
- Confirmed time

## 7. Acceptance Criteria

The feature is accepted when:

1. Two authorized users can join the same room and communicate by video and audio.
2. An unauthorized user cannot obtain room credentials.
3. Both users see a clear transcription notice before joining.
4. Live transcript segments appear with correct ordering and speaker labels.
5. Muting a microphone prevents that participant's audio from being transmitted.
6. A disconnected participant can reconnect without appearing twice.
7. The host can end the meeting for everyone.
8. The final transcript remains available after the meeting.
9. Draft decisions and actions link to transcript evidence.
10. The host can edit and confirm the outcomes.

## 8. Recommended Delivery Slices

### Slice 1: Room Prototype

- Two authenticated test users
- Camera and microphone
- Join and leave
- Video grid
- Local development only

### Slice 2: Controlled Meeting

- Scheduled meeting
- Organization authorization
- Secure room credentials
- Participant state
- Host end-meeting control

### Slice 3: Live Transcript

- Audio transcription stream
- Partial and final transcript
- Speaker mapping
- Transcript persistence

### Slice 4: Meeting Record

- Final transcript
- Processing state
- Summary
- Decisions and actions
- Evidence links

### Slice 5: Trust and Pilot Readiness

- Consent
- Review and confirmation
- Audit events
- Reconnection
- Failure recovery
- Reliability measurements

