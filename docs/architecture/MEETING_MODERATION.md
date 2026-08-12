# Meeting moderation and admission

Quantum Room treats admission and moderation as server-authorized operations.
The browser never receives a host API credential.

## Entry flow

1. A signed-in user must belong to the meeting organization and be explicitly
   listed in `meeting_participants`.
2. Hosts and co-hosts can enter directly.
3. Participants create an idempotent waiting-room request.
4. The token endpoint returns `202` while the request is pending. The prejoin
   client polls without exposing media credentials.
5. A host admits or rejects the request from inside the meeting.
6. An admitted participant receives a short-lived LiveKit token constrained by
   the current microphone and screen-sharing policy.

Meeting locks prevent new pending requests from entering. Previously admitted
participants can reconnect safely.

## Moderation

Host actions are checked against the meeting participant role and executed by
the server through the LiveKit room service. Supported actions include muting,
muting everyone, removing a participant with token revocation, promoting a
co-host, changing publishing permissions, locking the meeting, and closing the
room for everyone.

Every moderation action is appended to `meeting_audit_events`. Waiting-room
decisions also store the deciding user and timestamp.
