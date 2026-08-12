# Initial Product Scope

Version: 0.1  
Status: Draft for validation

## 1. Product

Quantum Room is a live video meeting application for internal organizational teams.

During a meeting, it creates a real-time transcript. After the meeting, it turns the conversation into a reviewable summary, decisions, action items, questions, and risks.

The first product promise is:

> Hold a real team meeting, receive a trustworthy transcript, and leave with confirmed decisions and accountable actions.

## 2. Initial User

The first target user is a member of an internal product or engineering team.

Typical roles:

- Host: creates and controls the meeting
- Participant: joins and speaks in the meeting
- Reviewer: confirms the meeting outcomes
- Organization administrator: manages users, permissions, and policies

For the first release, the host is also the reviewer.

## 3. Initial Meeting Type

The first supported meeting is a scheduled internal team meeting with:

- 2 to 10 participants
- Up to 60 minutes duration
- Camera and microphone
- Screen sharing
- A single organization
- Participants who have signed-in accounts
- English as the initial transcription language

Examples:

- Daily or weekly team meeting
- Planning meeting
- Project review
- Product decision meeting
- Retrospective

## 4. Core User Journey

### Before the Meeting

1. The host signs in.
2. The host creates a meeting.
3. The host enters a title, date, participants, and optional agenda.
4. Participants receive or copy a secure meeting link.
5. The meeting page explains that audio will be transcribed.

### Joining the Meeting

1. The user opens the meeting link.
2. The user checks camera and microphone.
3. The user sees the transcription and recording notice.
4. The user provides the required consent.
5. The user joins the room.

### During the Meeting

1. Participants see and hear each other.
2. Participants can mute, unmute, enable or disable video, and share their screen.
3. The platform receives meeting audio.
4. A live transcript appears with speaker names and timestamps.
5. Participants can correct their own displayed name.
6. The host can start, pause, or stop transcription according to policy.

### Ending the Meeting

1. The host ends the meeting.
2. The platform finalizes the transcript.
3. The platform generates draft meeting intelligence.
4. The host sees the processing status.

### Reviewing the Meeting

1. The host reviews the summary.
2. The host checks decisions and action items against transcript evidence.
3. The host corrects owners, dates, or wording.
4. The host confirms the official outcomes.
5. Participants can view the confirmed meeting record.

## 5. First-Release Capabilities

### Identity and Organization

- Sign in
- Create or join an organization
- Organization membership
- Host, participant, and administrator roles
- Organization-level access isolation

### Meeting Scheduling

- Create a meeting
- Set title, description, date, and agenda
- Invite internal participants
- Generate a secure joining link
- View upcoming and previous meetings

### Live Video Room

- Join and leave
- Camera on and off
- Microphone mute and unmute
- Participant list
- Active-speaker indication
- Screen sharing
- Host controls
- Connection-state display

### Live Transcription

- Stream meeting audio for transcription
- Show partial transcript text
- Replace partial text with final text
- Identify speakers
- Add timestamps
- Continue after temporary connection loss
- Clearly display transcription state

### Meeting Intelligence

- Final transcript
- Concise summary
- Decisions
- Action items
- Owners
- Due dates
- Open questions
- Risks
- Evidence links to transcript segments
- Confidence for uncertain results

### Review and Confirmation

- Edit draft results
- Delete incorrect results
- Add missing results
- Resolve unknown owners
- Confirm official outcomes
- Record who confirmed and when
- Preserve an audit history

### Search

- Search meeting titles
- Search transcripts
- Search summaries
- Search decisions
- Search action items
- Filter by participant and date

## 6. Permissions

### Host

- Create and manage the meeting
- Invite participants
- Start and end the meeting
- Control transcription
- Remove a participant
- Review and confirm outcomes

### Participant

- Join an authorized meeting
- Use audio and video
- View the live transcript
- View confirmed outcomes
- Report transcript errors

### Organization Administrator

- Manage organization membership
- Configure meeting and retention policies
- View organization-level audit events
- Disable a user's access

No user may access meetings belonging to another organization.

## 7. Consent and Privacy

Before joining, each participant must see:

- That the meeting is being transcribed
- Whether audio or video is stored
- Who can access the meeting record
- The applicable retention policy

The system must record the participant's consent event.

If consent is declined, the initial product will prevent the participant from joining the transcribed room.

The interface must always show when transcription or recording is active.

## 8. First-Release Recording Decision

Live transcription is required.

Permanent video recording is not required for the first release.

The initial system may temporarily process audio needed for transcription. Storing complete audio or video must be controlled by an explicit organization policy and visible participant consent.

This keeps the first release focused while reducing storage, privacy, and compliance risk.

## 9. Success Metrics

### Product

- At least 70% of completed meetings reach confirmed outcomes
- At least 50% of pilot teams use the product weekly
- Median outcome-review time is under 5 minutes
- At least 60% of confirmed action items receive an owner

### Quality

- Word error rate is measured across pilot meetings
- At least 90% precision for extracted action items
- At least 85% precision for extracted decisions
- Fewer than 20% of extracted items require material correction
- Every extracted decision and action has transcript evidence

### Reliability

- At least 99% successful meeting joins during the pilot
- Live transcript appears within 3 seconds of speech under normal conditions
- Temporary network interruption does not corrupt the meeting record
- Processing failures are retryable

## 10. Explicitly Out of Scope

The first release will not include:

- Public webinars
- External anonymous guests
- Dial-in telephone support
- Breakout rooms
- Virtual backgrounds
- Reactions and entertainment effects
- Live translation
- Mobile native applications
- Large meetings above 10 participants
- Broad autonomous external actions
- Predictive organizational analytics
- A universal knowledge graph
- Permanent video recording by default

## 11. Release Gate

The pilot is ready only when:

- Organization isolation is tested
- Consent is visible and recorded
- Users can complete a stable video meeting
- Live transcripts are attributed to speakers
- Final outcomes link to transcript evidence
- Hosts can correct and confirm outcomes
- Failures are visible and retryable
- Critical actions have audit records

## 12. Open Product Decisions

These decisions must be validated before production:

1. Whether organizations may enable permanent audio or video recording
2. Exact default retention period
3. Whether participants may edit the shared transcript
4. Whether a host can admit someone after transcription begins
5. Whether confirmed decisions require approval from more than one person
6. Which geographical regions the initial product supports

