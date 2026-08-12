# Quantum Room enterprise setup

## Adoption flow

1. An owner adds and verifies the organization email domain with the displayed DNS TXT record.
2. The owner enables Google, Microsoft, or SAML company sign-in.
3. The owner creates a one-time SCIM token and connects the company identity directory to the displayed SCIM base URL.
4. SCIM creates, updates, deactivates, and groups members into Quantum Room teams.
5. The owner connects calendars, communication tools, and work systems in **Enterprise**.
6. Meeting creation queues calendar invitations and a reminder 15 minutes before the start.
7. Ending a meeting notifies connected communication systems. Human-confirmed actions are sent to subscribed work systems.

## Secret handling

Quantum Room does not store provider access tokens in the database. Enterprise settings store a secret reference such as `PRODUCTION_JIRA`. The deployment supplies the value as `INTEGRATION_SECRET_PRODUCTION_JIRA`.

Run the integration delivery endpoint from a trusted scheduler every minute:

`POST /api/integrations/deliver`

Use `Authorization: Bearer <INTEGRATION_WORKER_SECRET>`. Delivery uses durable jobs, unique event keys, retries with backoff, and a dead-letter state visible in Enterprise settings.

## Provider settings

- Google Calendar / Outlook Calendar: OAuth access-token secret reference.
- Slack / Teams: webhook URL in the secret reference.
- Email: `apiEndpoint` and `from` in provider settings; API token in the secret reference.
- Jira: `baseUrl` and `projectKey`.
- Linear: `teamId`.
- Asana: `workspaceId`.
- Notion: `databaseId`.
- GitHub: `repository` in `owner/repository` form.
- Monday.com: `boardId`.

## SAML

Configure `entryPoint`, `issuer`, and `idpCert` in the SAML provider settings. The assertion consumer URL is:

`<APP_URL>/api/auth/sso/saml/callback`

Signed assertions and responses are required. Users are admitted only when their email domain is verified for an organization with that identity provider enabled.
