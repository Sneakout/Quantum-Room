# Post-meeting intelligence

After the host ends a meeting, Quantum Room preserves the transcript and moves the meeting into processing. The host can generate a structured meeting record containing a summary, decisions, actions, questions, and risks.

Every proposed outcome must cite one or more transcript segment IDs. The server rejects model output that cites a segment outside the meeting. Generated content remains a draft until the host reviews, edits, accepts, or rejects each item and confirms the record.

Only confirmed actions and decisions enter the organization dashboard. The original evidence and every host revision remain stored for accountability.

## State flow

`scheduled/live → processing → review_required → confirmed`

- `processing`: the meeting ended and the transcript is ready for analysis.
- `review_required`: AI-generated drafts exist, but are not organizational truth.
- `confirmed`: the host approved the meeting record and its accepted outcomes.

The analysis request uses the OpenAI Responses API with strict Structured Outputs. `OPENAI_INTELLIGENCE_MODEL` controls the model and defaults to `gpt-5.6`.
