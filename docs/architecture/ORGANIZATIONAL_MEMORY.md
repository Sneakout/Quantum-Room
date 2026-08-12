# Phase 8: Organizational memory

## Outcome

Quantum Room now connects authorized meetings into a durable, searchable evidence system. Members can find what was said, understand why a decision was made, trace how it changed, and see organization-level execution patterns.

## Authorization model

Search, decision memory, Q&A retrieval, and insight calculations begin from meetings where the signed-in member is an authorized participant. Organization membership alone does not silently grant access to every transcript. Evidence returned by the model is validated against the retrieved authorized ID set before it reaches the UI.

## Search and organization Q&A

PostgreSQL full-text indexes cover transcript text, outcome titles/details, and meeting metadata. Search supports transcript, decision, and action types with person, project, meeting, and date filters.

Cross-meeting questions use a retrieval-first pattern:

1. Retrieve only authorized transcript and confirmed-outcome evidence.
2. Send the bounded evidence set and question to the OpenAI Responses API.
3. Require a strict structured response containing answer, evidence IDs, and limitations.
4. Reject any response that cites an ID outside the authorized retrieval set.
5. Store the question, answer, evidence IDs, model, user, and organization for auditability.

This follows OpenAI’s Structured Outputs guidance: use `text.format` with strict JSON Schema for typed model responses, while still validating substantive evidence in application code.

## Decision memory

The decision timeline includes the confirmed decision, owner, project, related meeting, original transcript evidence, and human revision history. Hosts and administrators can explicitly connect decisions as:

- Supersedes
- Contradicts
- Depends on
- Relates to

Relationships are human-curated. Quantum Room never silently marks one decision as replacing another.

## Organizational insights

The Insights workspace calculates from authorized records:

- Repeated unresolved topics across meetings
- Average decision turnaround time
- Commitment completion rate
- Meeting effectiveness score
- Workload concentration and overdue load
- Cross-meeting dependencies and contradictions
- Confirmed and emerging risks

Meeting effectiveness is a directional operational signal based on confirmed outcomes and action follow-through, not a judgment of participant performance.

## Data model

Migration `010_organizational_memory.sql` adds projects, meeting-project links, decision relationships, organization memory query history, and full-text indexes. Existing transcript evidence, intelligence revisions, action history, and carry-forward records remain the sources of truth.

## Main implementation surfaces

- `frontend/app/memory/page.tsx`
- `frontend/components/memory-workspace.tsx`
- `frontend/components/decision-relationship-manager.tsx`
- `frontend/app/api/memory/search/route.ts`
- `frontend/app/api/memory/ask/route.ts`
- `frontend/app/api/memory/decisions/route.ts`
- `frontend/app/insights/page.tsx`
- `frontend/components/insights-dashboard.tsx`
- `frontend/app/api/insights/route.ts`

## Scaling path

PostgreSQL full-text retrieval is appropriate for the internal pilot. At larger scale, add hybrid semantic retrieval using organization-scoped embeddings, retain the same authorization join before ranking, and keep the existing final evidence-ID validation. Insight definitions should be versioned before they are used for executive reporting.
