# Slice 1 Architecture: Live Video Prototype

Status: Implemented

## Purpose

Prove that two test users can securely enter the same browser-based video room
and communicate using camera, microphone, and screen sharing.

## Flow

```text
User enters a display name
        ↓
Server validates the name
        ↓
Server creates a signed, HTTP-only test session
        ↓
User completes camera and microphone check
        ↓
Browser requests a room token
        ↓
Server verifies the signed session
        ↓
Server creates a short-lived LiveKit token
        ↓
Browser connects directly to the LiveKit room
```

## Security Boundary

- LiveKit API credentials remain on the server.
- The browser receives only a short-lived participant token.
- The test session is signed and stored in an HTTP-only cookie.
- The token endpoint permits only the prototype `team-standup` room.
- Production deployment requires a strong `SESSION_SECRET`.

## Persistent Foundation Added

The application now includes PostgreSQL-backed users, organizations, sessions,
meetings, invitations, consent, attendance, audit events, and unique LiveKit
room authorization.

## Current Limitations

- Email/password authentication still needs password reset, email verification,
  rate limiting, and multi-factor authentication before production.
- Organization member administration is not implemented yet.
- Host end-meeting controls are not implemented.
- Participant capacity is not yet enforced.
- Live transcription is not implemented.
- Consent and attendance are persisted, but retention administration is pending.
- LiveKit credentials and service deployment are externally configured.

## Next Slice

Replace prototype identity and the fixed room with:

- Persistent organizations and users
- Scheduled meeting records
- Invitations and authorization
- Unique room identifiers
- Host and participant roles
- Persisted consent events
- Meeting lifecycle states
