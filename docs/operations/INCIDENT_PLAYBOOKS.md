# Incident playbooks

## Severity

- SEV-1: users cannot join meetings, tenant isolation concern, data loss, credential exposure, or recording/consent breach.
- SEV-2: degraded meetings, delayed transcripts, stalled workers, failed integrations, or partial regional outage.
- SEV-3: isolated defect with a safe workaround.

Assign an incident commander, operations lead, communications lead, and scribe. Preserve logs and timestamps. Never paste credentials, transcript content, or personal data into public incident channels.

## Meeting join outage

1. Confirm `/api/health/live`, `/api/health/ready`, PostgreSQL, LiveKit, DNS, TLS, and recent deployments.
2. Stop rollout and route traffic to the last healthy image when the failure follows deployment.
3. Do not bypass consent, authentication, waiting-room, or tenant checks to restore service.
4. Verify recovery with an account host and a link-only guest, including audio and reconnect.

## Database or migration incident

1. Stop deployments and nonessential workers; keep the database available for read-only diagnosis.
2. Identify the migration filename, transaction state, locks, and affected tables.
3. Prefer a forward additive correction. Do not edit an applied migration or manually delete its ledger row.
4. Restore into isolation first when data recovery is required. Compare counts and tenant boundaries before controlled promotion.

## Worker queue stalled

1. Check queue age, expired leases, failure rate, database locks, and downstream API health.
2. Allow expired leases to return jobs to `retry_wait`; do not duplicate jobs manually.
3. Pause execution agents when a downstream write API is unstable or idempotency is uncertain.
4. Inspect dead-letter jobs and approval state before replaying by original idempotency key.

## Intelligence degradation

1. Freeze model and prompt rollout; record affected model and prompt versions.
2. Run the trusted-intelligence dataset and inspect hallucination, contradiction, evidence, cost, and latency gates.
3. Disable automatic intelligence generation if unsupported claims could reach users. Preserve transcripts and human-confirmed records.
4. Roll back the model/prompt configuration and compare human correction rates before restoring rollout.

## Suspected security or tenant-isolation breach

1. Declare SEV-1, disable affected tokens/integrations, preserve audit logs, and restrict access to the response team.
2. Identify affected tenants and data categories without broadening access during investigation.
3. Rotate exposed credentials, invalidate sessions, and stop affected agents or synchronization workers.
4. Follow legal notification requirements and provide a factual timeline. Do not delete evidence during containment.

## Backup failure

1. Confirm whether snapshot creation, upload, encryption, retention, or verification failed.
2. Create a new backup without deleting the last known good copy.
3. Run an isolated restore drill immediately and record recovery-point and recovery-time results.
4. Escalate to SEV-1 if no verified restorable backup remains within the recovery objective.

## Closing an incident

Require evidence that service, queues, backups, and security controls are healthy. Publish a blameless review within five working days with timeline, customer impact, root cause, detection gap, corrective owners, due dates, and verification criteria.
