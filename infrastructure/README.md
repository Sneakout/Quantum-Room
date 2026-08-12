# Infrastructure

Infrastructure is organized into:

- Local development
- Deployment
- Database
- Queues
- Storage
- Monitoring
- Secrets configuration
- Terraform

Production changes require safe rollout, rollback, and observability.

## Local meeting services

Run `docker compose up -d` from `infrastructure/local` to start PostgreSQL and
the local LiveKit video server. The development server listens at
`ws://localhost:7880` and uses LiveKit's development-only `devkey` / `secret`
credentials configured in `frontend/.env.local`.

These credentials must never be used outside local development.
