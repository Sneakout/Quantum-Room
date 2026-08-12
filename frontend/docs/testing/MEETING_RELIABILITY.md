# Reliable meeting loop

This release adds repeatable checks for the path from invitation to a completed live meeting.

## Automated coverage

- `npm test` covers invitation IDs and passcodes, transcript ordering and duplicate suppression, bounded transcript retries, connection-state transitions, and recording consent/readiness failures.
- `npm run test:e2e` launches two isolated Chromium participants. A host creates a room, a link-only guest enters the passcode and consent, the host admits the guest, both join the same room, and the guest is taken offline and recovered.
- `npm run test:meeting-load:30`, `:60`, and `:100` connect transport-level participants to the configured LiveKit service and enforce failure-rate and connection-latency thresholds.
- `SIMULATE_SIGNAL_RECONNECT=1 npm run test:meeting-load:30` also forces and verifies a LiveKit signal reconnection.

The browser suite uses synthetic camera and microphone devices. It requires the local PostgreSQL and LiveKit services plus the values in `.env.local`.

## Load-test controls

- `LOAD_CONNECT_BATCH` controls connection concurrency (default 10).
- `LOAD_CONNECT_TIMEOUT_MS` bounds each participant connection (default 15000).
- `LOAD_MAX_FAILURE_RATE` defaults to 0.02.
- `LOAD_MAX_P95_CONNECT_MS` defaults to 5000.
- `LOAD_SIZES=30,60,100` selects a custom sequence.

The load harness measures room signalling, participant connection, subscription transport, and reconnect behavior. It does not publish 100 simultaneous camera streams. A production media-capacity certification still needs a dedicated staging deployment, realistic geographic clients, TURN traffic, and controlled audio/video publishers.

## Current local baseline

On 12 August 2026, the local LiveKit deployment completed:

| Participants | Connected | Failed | p50 | p95 | Maximum |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 30 | 30 | 0 | 1,190 ms | 1,723 ms | 1,735 ms |
| 60 | 60 | 0 | 1,326 ms | 3,977 ms | 3,997 ms |
| 100 | 100 | 0 | 1,304 ms | 3,063 ms | 3,286 ms |

The forced signal-reconnect check recovered in 1,015 ms. These numbers are a local regression baseline, not a production capacity promise.
