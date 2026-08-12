# Phase 5: Recording and governance

## Outcome

Quantum Room now treats recording as a governed lifecycle: consent, capture, processing, access, retention, export, and deletion are visible and auditable.

## Recording lifecycle

Hosts and co-hosts can start and stop a LiveKit room-composite recording. The server verifies that recording is allowed by organization policy and that every participant currently in the room consented to the current policy version. Audio, camera video, and screen sharing are captured by LiveKit Egress into configured S3-compatible storage.

The room shows a persistent red recording indicator and withdrawal control to every participant. A late joiner cannot enter an actively recorded room without recording consent. Ending the meeting stops any active recording before closing the room. Recording state progresses through starting, recording, processing, ready, failed, or deleted.

The meeting record contains a Recording & audit page. Authorized users can see processing status and open ready recordings. Access is recorded before a playback or download URL is released.

## Consent

Transcription and recording consent are separate, versioned records. Consent events and withdrawals are immutable audit events. Withdrawing recording consent leaves the room, preventing further capture under the withdrawn grant.

## Governance

Organization administrators can configure:

- Recording and transcription availability
- Retention period
- Download role
- Export availability
- Sensitive-data mode
- Provider-managed or customer-managed encryption policy

Sensitive-data mode prevents participant-level recording and file exports. Export policy is enforced server-side for recordings, files, and chat exports.

Administrators can place or release a legal hold. Meetings under an active hold cannot be deleted. Normal deletion is a soft deletion that removes the meeting from product views and marks recordings deleted while preserving the audit trail.

## Storage configuration

Production recording requires LiveKit Egress and these environment settings:

- `RECORDING_S3_BUCKET`
- `RECORDING_S3_REGION`
- `RECORDING_S3_ACCESS_KEY`
- `RECORDING_S3_SECRET_KEY`
- Optional `RECORDING_S3_ENDPOINT` and `RECORDING_S3_FORCE_PATH_STYLE`
- `RECORDING_PUBLIC_BASE_URL` for an authorized playback delivery origin

The playback origin should issue short-lived signed access in a production deployment. The application never returns storage credentials to the browser.

## Data model

Migration `007_recording_governance.sql` adds organization policies, versioned consent kinds, recording assets, legal holds, access events, and soft deletion fields. Existing `meeting_audit_events` remains the immutable history of changes.

## Operational follow-up

Run a two-person acceptance test against the deployed LiveKit Egress worker and storage account. Verify capture of camera, microphone, and screen share; late-join consent; provider failure state; legal hold; role-restricted export; and playback delivery from the configured private storage boundary.
