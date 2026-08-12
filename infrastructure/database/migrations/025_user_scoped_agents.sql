ALTER TABLE agent_artifacts ADD COLUMN created_for_user_id UUID REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX agent_artifacts_user_idx ON agent_artifacts(organization_id,created_for_user_id,created_at DESC);

CREATE TABLE agent_delegations (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 grantor_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,delegate_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 agent_definition_id UUID REFERENCES agent_definitions(id) ON DELETE CASCADE,scope_type TEXT NOT NULL CHECK(scope_type IN ('meeting','agent')),
 scope_id UUID,permissions TEXT[] NOT NULL DEFAULT ARRAY['read','run'],reason TEXT NOT NULL,effective_from TIMESTAMPTZ NOT NULL DEFAULT now(),expires_at TIMESTAMPTZ,
 revoked_at TIMESTAMPTZ,revoked_by UUID REFERENCES users(id) ON DELETE SET NULL,created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 CHECK(grantor_user_id<>delegate_user_id),CHECK((scope_type='meeting' AND scope_id IS NOT NULL) OR scope_type='agent')
);
CREATE INDEX agent_delegations_active_idx ON agent_delegations(organization_id,delegate_user_id,effective_from,expires_at) WHERE revoked_at IS NULL;

CREATE TABLE agent_run_access_snapshots (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),run_id UUID NOT NULL UNIQUE REFERENCES agent_runs(id) ON DELETE CASCADE,organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 principal_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,principal_role TEXT NOT NULL,delegation_ids UUID[] NOT NULL DEFAULT '{}',access_basis JSONB NOT NULL,
 context_hash TEXT NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO agent_activity_events(organization_id,actor_type,event_type,summary,details)
SELECT id,'system','access.user_scope_enabled','User-scoped agent access enabled',jsonb_build_object('mode','deny_by_default') FROM organizations;
