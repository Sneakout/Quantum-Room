# Quantum Room operations

## Environments

Production and staging use separate databases, LiveKit projects, storage, OAuth applications, secrets, and organization data. Staging receives immutable images identified by commit SHA. Never copy production meeting content into staging; use generated fixtures.

Required services are the Next.js web process, PostgreSQL, LiveKit, the agent worker, integration-delivery worker, object storage, and the monitoring probe. `/api/health/live` verifies the web process. `/api/health/ready` verifies PostgreSQL and LiveKit without exposing credentials or internal errors.

## Deployment

1. Pull requests must pass `verify`, `migration-safety`, and `container` checks.
2. Merge through `main`; force pushes and branch deletion are prohibited.
3. Deploy the exact commit image to staging through the protected `staging` environment.
4. Apply additive migrations before switching traffic.
5. Run readiness, a two-person guest meeting, intelligence evaluation, and worker queue checks.
6. Promote the same image digest to production. Do not rebuild it.

Apply `.github/branch-protection.json` to `main` after connecting GitHub. Require one code-owner review, resolved conversations, linear history, and all three checks.

## Service objectives and alerts

- Availability target: 99.9% monthly for joining and active meeting traffic.
- Readiness alert: two consecutive minutes unavailable.
- Worker alert: oldest queued work over five minutes or any expired lease.
- Intelligence alert: failure rate above 5% for ten minutes.
- Backup alert: no successful backup for 25 hours.

Every alert must link to an incident playbook and identify an owning team. Alert delivery uses the configured monitoring platform; `npm run ops:health` can also notify `ALERT_WEBHOOK_URL` from a scheduler.

## Backups

Create daily encrypted provider snapshots plus a logical `pg_dump` using `npm run db:backup`. Store backups in a different account/region with object lock and a 30-day minimum retention period. Encryption keys must live outside the database account.

Run the isolated restore drill weekly. `npm run db:restore-drill -- /path/to/backup.dump` validates the manifest checksum, restores into a non-production target, and compares critical table counts. A backup is not considered successful until a restore drill has passed.

## Migration policy

Migrations are immutable after application and protected by SHA-256 checksums. Only additive, backward-compatible changes may deploy with application code. Destructive changes require an explicit expand/migrate/contract sequence, a measured backfill, rollback instructions, and the `migration-safety: approved-destructive` marker after review. The runner uses a database advisory lock; preflight uses short lock and statement timeouts and rolls pending changes back.
