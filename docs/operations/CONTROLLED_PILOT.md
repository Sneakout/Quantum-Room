# Quantum Room controlled pilot

## Purpose

The pilot validates whether a small internal team can hold reliable meetings, trust the evidence-linked outcomes, and safely use governed agents. It is not authorization for broad production use.

## Default safety envelope

- 5–15 named participants in one organization.
- 10–20 non-sensitive internal meetings over two to four weeks.
- Recording disabled unless the pilot owner explicitly enables it.
- Transcription and recording consent remain separate and visible.
- Thirty-day retention, adjustable only between 1 and 90 days.
- Agent writes require human approval; `draft_only` is available for a stricter pilot.
- A pilot pause blocks state-changing agent actions immediately.
- No mailbox content or unrelated meeting data is ingested.

## Before activation

Open **Organization controls → Pilot control** and complete every readiness item. Add a support contact and an incident contact. Quantum Room will reject activation until the readiness gate is complete.

The pilot owner must then:

1. Select participants and explain the scope.
2. Share the consent and privacy notice.
3. Confirm retention and deletion expectations.
4. Run one host-and-guest rehearsal.
5. Verify the approval inbox and emergency agent stop.
6. Confirm backup restoration and the incident contact.

## Operating rhythm

- Participants submit **Pilot feedback** after meetings.
- The pilot owner reviews metrics and open incidents at least weekly.
- High or critical privacy, consent, authorization, or data-loss concerns require an immediate pause.
- AI decisions and actions remain proposals until a person confirms them.
- Expand the cohort only after the current cohort meets the exit gate.

## Exit gate

Recommended minimums are 95% meeting-join success, 90% evidence precision, 70% reuse intent, no unresolved critical incident, no unauthorized data exposure, and successful deletion and restore exercises. Human review—not metrics alone—makes the final go/no-go decision.

## Incident response

Pause the pilot in **Pilot control**, use the agent emergency stop if needed, preserve audit evidence, and follow [INCIDENT_PLAYBOOKS.md](./INCIDENT_PLAYBOOKS.md). Do not bypass consent or authorization to restore service.
