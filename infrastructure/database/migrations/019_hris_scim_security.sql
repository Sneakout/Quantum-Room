CREATE TABLE organization_data_protection_policies (
 organization_id UUID PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
 max_deactivation_percent NUMERIC(5,2) NOT NULL DEFAULT 10 CHECK(max_deactivation_percent BETWEEN 0 AND 100),max_deactivation_count INTEGER NOT NULL DEFAULT 25 CHECK(max_deactivation_count>=0),
 directory_history_retention_days INTEGER NOT NULL DEFAULT 2555 CHECK(directory_history_retention_days BETWEEN 30 AND 3650),
 ai_allowed_context_fields TEXT[] NOT NULL DEFAULT ARRAY['name','job_title','unit_membership','meeting_role','manager_relationship','authority_policy'],
 reporting_relationship_view_roles TEXT[] NOT NULL DEFAULT ARRAY['owner','admin'],require_preview_before_hris_apply BOOLEAN NOT NULL DEFAULT true,
 updated_by UUID REFERENCES users(id) ON DELETE SET NULL,updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO organization_data_protection_policies(organization_id) SELECT id FROM organizations ON CONFLICT DO NOTHING;

CREATE TABLE encrypted_connector_credentials (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,provider TEXT NOT NULL,
 key_version INTEGER NOT NULL DEFAULT 1,ciphertext TEXT NOT NULL,iv TEXT NOT NULL,auth_tag TEXT NOT NULL,fingerprint TEXT NOT NULL,
 created_by UUID REFERENCES users(id) ON DELETE SET NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT now(),rotated_at TIMESTAMPTZ,revoked_at TIMESTAMPTZ,
 UNIQUE(organization_id,provider,fingerprint)
);

CREATE TABLE hris_connections (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,source_id UUID NOT NULL UNIQUE REFERENCES organization_directory_sources(id) ON DELETE CASCADE,
 provider TEXT NOT NULL CHECK(provider IN ('workday')),display_name TEXT NOT NULL,base_url TEXT NOT NULL,tenant TEXT NOT NULL,api_version TEXT NOT NULL DEFAULT 'v7',credential_id UUID NOT NULL REFERENCES encrypted_connector_credentials(id) ON DELETE RESTRICT,
 status TEXT NOT NULL DEFAULT 'connected' CHECK(status IN ('connected','syncing','approval_required','error','paused','disconnected')),
 last_preview_at TIMESTAMPTZ,last_applied_at TIMESTAMPTZ,last_error TEXT,created_by UUID REFERENCES users(id) ON DELETE SET NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT now(),updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 UNIQUE(organization_id,provider,tenant)
);
CREATE TABLE hris_sync_runs (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),connection_id UUID NOT NULL REFERENCES hris_connections(id) ON DELETE CASCADE,organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 mode TEXT NOT NULL CHECK(mode IN ('preview','apply')),status TEXT NOT NULL DEFAULT 'running' CHECK(status IN ('running','completed','failed','approval_required','cancelled')),
 requested_by UUID REFERENCES users(id) ON DELETE SET NULL,snapshot_hash TEXT,counters JSONB NOT NULL DEFAULT '{}',deactivation_count INTEGER NOT NULL DEFAULT 0,deactivation_percent NUMERIC(5,2) NOT NULL DEFAULT 0,
 approved_by UUID REFERENCES users(id) ON DELETE SET NULL,approved_at TIMESTAMPTZ,error TEXT,started_at TIMESTAMPTZ NOT NULL DEFAULT now(),completed_at TIMESTAMPTZ
);
CREATE TABLE hris_worker_snapshots (
 connection_id UUID NOT NULL REFERENCES hris_connections(id) ON DELETE CASCADE,organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 external_id TEXT NOT NULL,payload JSONB NOT NULL,payload_hash TEXT NOT NULL,active BOOLEAN NOT NULL,last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),deleted_at TIMESTAMPTZ,
 PRIMARY KEY(connection_id,external_id)
);

CREATE TABLE directory_field_provenance (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,entity_type TEXT NOT NULL,entity_id UUID NOT NULL,
 field_path TEXT NOT NULL,source_id UUID REFERENCES organization_directory_sources(id) ON DELETE SET NULL,external_object_id TEXT,source_value_hash TEXT NOT NULL,
 effective_from TIMESTAMPTZ NOT NULL DEFAULT now(),effective_until TIMESTAMPTZ,sync_run_id UUID,created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX directory_field_provenance_current_idx ON directory_field_provenance(organization_id,entity_type,entity_id,field_path) WHERE effective_until IS NULL;

CREATE TABLE directory_sync_audit_events (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,source_id UUID REFERENCES organization_directory_sources(id) ON DELETE SET NULL,
 actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,run_id UUID,event_type TEXT NOT NULL,severity TEXT NOT NULL DEFAULT 'info' CHECK(severity IN ('info','warning','critical')),
 counts JSONB NOT NULL DEFAULT '{}',details JSONB NOT NULL DEFAULT '{}',created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX directory_sync_audit_tenant_idx ON directory_sync_audit_events(organization_id,created_at DESC);

CREATE TABLE person_deletion_requests (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 request_type TEXT NOT NULL CHECK(request_type IN ('access','delete','anonymize')),status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','processing','completed','rejected','blocked_legal_hold')),
 requested_by UUID REFERENCES users(id) ON DELETE SET NULL,reason TEXT NOT NULL DEFAULT '',approved_by UUID REFERENCES users(id) ON DELETE SET NULL,requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),completed_at TIMESTAMPTZ,details JSONB NOT NULL DEFAULT '{}'
);
CREATE TABLE deleted_identity_tombstones (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,source_id UUID REFERENCES organization_directory_sources(id) ON DELETE SET NULL,
 external_id_hash TEXT NOT NULL,email_hash TEXT,deleted_at TIMESTAMPTZ NOT NULL DEFAULT now(),expires_at TIMESTAMPTZ NOT NULL,UNIQUE(organization_id,source_id,external_id_hash)
);

ALTER TABLE scim_tokens ADD COLUMN IF NOT EXISTS source_id UUID REFERENCES organization_directory_sources(id) ON DELETE SET NULL;
ALTER TABLE scim_tokens ADD COLUMN IF NOT EXISTS max_deactivation_percent NUMERIC(5,2) NOT NULL DEFAULT 10;
