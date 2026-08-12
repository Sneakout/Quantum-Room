# Secure core operations

## Required production secrets

Use independent, randomly generated values for `SESSION_SECRET`,
`RATE_LIMIT_SECRET`, `MEETING_INVITE_SECRET`, and
`INTEGRATION_WORKER_SECRET`. Store them in the deployment secret manager, not
in source control or application logs.

The OpenAI key disclosed during development must be revoked in the OpenAI
project and replaced in local and deployed secret stores. Do not reactivate or
reuse the disclosed value.

## Trusted origins

`APP_URL` is the canonical browser origin. `TRUSTED_ORIGINS` is a comma-separated
list used only when additional first-party origins are required. Never use a
wildcard. Browser mutations carrying a session cookie are rejected unless they
come from one of these origins.

## Machine endpoints

SCIM uses organization-scoped bearer tokens. Synchronization and worker routes
use `INTEGRATION_WORKER_SECRET`. These endpoints do not use browser sessions and
are exempt from browser-origin checks, but remain rate limited.

## Rate limits

Counters are stored in PostgreSQL as content-free hashes. This works across all
application instances. Authentication also has an account-identity limit, and
guest meeting passcodes have a per-invitation and per-address limit.

Expired counters should be deleted by a scheduled maintenance job:

```sql
DELETE FROM api_rate_limits WHERE expires_at < now();
```
