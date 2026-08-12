# HRIS, SCIM, and directory data protection

Quantum Room directory connectors are identity and organization-structure connectors. They do not request mailbox scopes, call mailbox APIs, or ingest email/message bodies.

## Connector boundaries

- Microsoft Entra: `User.Read.All` and `Group.Read.All`; users, managers, groups, Teams classification, and memberships only.
- Google Workspace: read-only user, organizational-unit, group, and group-member Directory scopes only.
- Workday: an official HTTPS Workday host and the configured workers collection only. The integration system user must have view-only access to the required worker and supervisory-organization domains.
- SCIM: core User plus RFC 7643 Enterprise User. Bearer tokens are hashed; raw tokens are never stored.

No connector has a code path for mailbox, calendar content, chat content, or email-body ingestion.

## Security controls

- Workday OAuth credentials are encrypted with AES-256-GCM. Authenticated additional data binds ciphertext to its tenant and provider.
- Every provider query and mutation includes the organization ID. Connector records, staged objects, audit events, policies, and provenance carry tenant ownership.
- Field provenance records source, external object, value hash, effective period, and synchronization run.
- Reporting relationships are exposed to administrators and to the AI only when needed for meeting participants and their bounded manager chain.
- Synchronization is audited with source, actor, run, counts, severity, and timestamp.
- Deactivation thresholds stop Microsoft, Google, and Workday synchronization before unsafe changes. Workday approval is bound to an exact snapshot hash.
- Historical graph records are effective-dated. Retention is controlled per organization.
- Privacy deletion checks legal holds, creates non-reversible source tombstones, removes source payloads, and anonymizes personal fields while retaining referential integrity.
- Authority reasoning omits email addresses and includes only participant roles, job titles, relevant unit memberships, bounded reporting paths, and active policies.

## Required production configuration

`CONNECTOR_ENCRYPTION_KEY` must be a base64-encoded random 32-byte key stored in a production secret manager. Rotate it through a controlled credential-rotation operation. `INTEGRATION_WORKER_SECRET` protects scheduler endpoints.
