# Phase 7: Post-meeting execution

## Outcome

Confirmed meeting actions are now durable organizational commitments. They remain visible until completed, changed, or explicitly cancelled, and every change is explainable through history.

## Human review

The meeting host can edit the generated summary, decisions, actions, questions, and risks before confirmation. Proposals can be accepted or rejected. Missing outcomes can be added manually. Action owners are selected from real organization members, not entered as unverified text, and due dates remain editable during review.

Confirmation records the reviewer and preserves AI evidence. Human-added outcomes are marked as such in revision history.

## Action management

The Actions workspace prioritizes open, overdue, and at-risk commitments. Owners, meeting hosts, and administrators receive the appropriate controls:

- Complete or reopen an action
- Mark or clear at-risk status with a reason
- Comment with progress or blockers
- Review the complete event and comment history
- Reassign to another organization member
- Change the due date
- Explicitly cancel an action
- Carry unresolved work into a scheduled meeting

Overdue state is computed from the confirmed action’s due date. Cancellation is distinct from completion so abandoned commitments do not disappear without explanation.

## Follow-through

Each user has a personal commitment dashboard with overdue, at-risk, and due-soon counts. Daily, weekly, or disabled digest preferences are stored per user. The initial release delivers reminders inside Quantum Room and creates escalation signals for overdue work; external email or chat delivery can consume the same reminder-event queue later.

Meeting creation shows open commitments from previous meetings. Organizers can select commitments to carry forward, and those commitments appear during the next room’s preparation step with their owner, due date, and source meeting.

## Data integrity

Migration `009_post_meeting_execution.sql` adds comments, append-only action history, carry-forward links, reminder preferences and events, risk state, completion timestamps, cancellation timestamps, and last-activity tracking.

The database history trigger captures every action mutation, while user operations add an explicit actor event. This preserves both the changed values and the person responsible.

## Main implementation surfaces

- `frontend/app/actions/page.tsx`
- `frontend/components/action-workspace.tsx`
- `frontend/app/api/actions/route.ts`
- `frontend/app/api/actions/[actionId]/route.ts`
- `frontend/components/meeting-record.tsx`
- `frontend/app/api/meetings/[meetingId]/intelligence/review/route.ts`
- `infrastructure/database/migrations/009_post_meeting_execution.sql`

## Operational follow-up

In-app reminders are complete. Production email, Slack, or Teams delivery should be implemented as a worker that claims queued `action_reminder_events`, sends through the organization’s configured channel, and records delivery or failure without changing action truth.
