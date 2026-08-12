# Phase 6: Quantum Room live intelligence

## Product principle

Live intelligence is evidence-backed assistance, not an automated source of truth. Quantum Room detects possible meaning while people are talking, shows exactly why it detected it, and requires a person to confirm consequential outcomes.

## Live understanding

The host client analyzes the latest speaker-attributed transcript when new segments arrive. Detection is deliberately conservative and classifies:

- Current topics
- Forming decisions
- Committed actions
- Open questions
- Risks
- Unresolved matters

Repeated transcript fingerprints are not analyzed twice. Existing active items are supplied to the detector to reduce duplication. Every saved item must cite transcript segment IDs belonging to the meeting.

## Evidence experience

Each item displays its speaker, timestamp, confidence, transcript excerpt, and evidence stance. Evidence may support an item, conflict with it, or be ambiguous. Low-confidence and ambiguous items receive a visible warning; conflicts receive a stronger warning.

The original short audio chunk is retained with each transcript segment so authorized participants can replay the relevant moment. Replays are written to meeting access history. Participants can correct attribution, and the original speaker, corrected speaker, correcting user, reason, and timestamp are preserved.

## Human confirmation

Hosts and co-hosts can confirm, dismiss, reopen, or complete detected items. Actions can be assigned with a due date. The proposed owner must accept or decline ownership.

Confirmed live decisions and outcomes are carried into post-meeting intelligence with their original evidence links. AI-generated post-meeting outcomes cannot silently replace confirmed live outcomes.

Before ending, the host receives a list of forming or reopened decisions, actions, questions, risks, and unresolved matters. The host can return to the room to resolve them or explicitly end while carrying them forward.

## Main implementation surfaces

- `infrastructure/database/migrations/008_live_intelligence.sql`
- `frontend/app/api/meetings/[meetingId]/live-intelligence/route.ts`
- `frontend/app/api/meetings/[meetingId]/transcript/audio/route.ts`
- `frontend/components/live-intelligence-panel.tsx`
- `frontend/lib/intelligence.ts`

## Operational notes

Live detection requires `OPENAI_API_KEY` and `OPENAI_INTELLIGENCE_MODEL`. Audio evidence is currently stored in PostgreSQL for a controlled internal pilot. Move audio chunks to encrypted object storage with lifecycle policies before broad production use.

Acceptance testing should use at least two speakers and deliberately include a tentative suggestion, an explicit decision, a conflicting objection, an assigned action, and an unresolved question. Verify that only the explicit decision is confirmable with strong evidence and that attribution corrections and owner acceptance appear for both participants.
