# Phase 4: Chat, captions and collaboration

## Product outcome

Quantum Room now supports participation beyond spoken video. Meeting members can communicate privately or with the room, follow live captions, and work together on notes, polls, agendas, files, and accountable actions without leaving the meeting.

## Meeting chat

- Persistent group and direct messages with sender names and timestamps
- Unread message count in the meeting controls
- Clickable web links and emoji reactions
- Authorized file sharing and downloads, limited to 10 MB per file
- Plain-text chat export
- Host-controlled retention periods of 1, 7, 30, 90, or 365 days
- Direct messages are visible only to their sender and recipient

Chat and file access use the existing meeting authorization checks. Files are stored in PostgreSQL for this initial internal-team release; object storage should replace this before high-volume production use.

## Captions and accessibility

- Live speaker-attributed captions over the video stage
- Caption size and spoken-language selection
- Keyboard shortcuts for microphone, camera, chat, participants, hand raising, and fullscreen
- High-contrast and reduced-motion modes
- Live-region announcements and labels on key controls

Caption generation uses the existing OpenAI transcription pipeline and therefore requires `OPENAI_API_KEY`. The selected language guides speech recognition; this phase does not translate captions into another language.

## Collaboration workspace

- Shared meeting notes
- Editable agenda
- Poll creation, voting, and live totals
- Shared action list with owners and completion status
- Meeting-member assignment for actions

Collaboration data is persisted per meeting and refreshed while the meeting is open.

## Main implementation surfaces

- `frontend/components/meeting-collaboration.tsx`
- `frontend/components/meeting-experience.tsx`
- `frontend/components/live-transcript.tsx`
- `frontend/app/api/meetings/[meetingId]/chat/route.ts`
- `frontend/app/api/meetings/[meetingId]/files/route.ts`
- `frontend/app/api/meetings/[meetingId]/collaboration/route.ts`
- `infrastructure/database/migrations/006_chat_collaboration.sql`

## Completion check

The frontend passes TypeScript checks, linting, a production build, and the production dependency security audit. Full multi-person acceptance should verify direct-message privacy, captions with a configured transcription key, keyboard-only participation, polling, file sharing, and action assignment in two separate browser sessions.
