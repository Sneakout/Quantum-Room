ALTER TYPE membership_role ADD VALUE IF NOT EXISTS 'owner';
ALTER TYPE membership_role ADD VALUE IF NOT EXISTS 'department_admin';

CREATE TABLE organization_domains (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 domain TEXT NOT NULL UNIQUE CHECK(domain=lower(domain)),verification_token TEXT NOT NULL,verified_at TIMESTAMPTZ,
 is_primary BOOLEAN NOT NULL DEFAULT false,created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE departments (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 name TEXT NOT NULL,parent_id UUID REFERENCES departments(id) ON DELETE SET NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT now(),UNIQUE(organization_id,name)
);
CREATE TABLE teams (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 department_id UUID REFERENCES departments(id) ON DELETE SET NULL,name TEXT NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT now(),UNIQUE(organization_id,name)
);
CREATE TABLE team_memberships(team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,is_lead BOOLEAN NOT NULL DEFAULT false,PRIMARY KEY(team_id,user_id));

CREATE TABLE identity_provider_configs (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 provider TEXT NOT NULL CHECK(provider IN ('google','microsoft','saml')),display_name TEXT NOT NULL,enabled BOOLEAN NOT NULL DEFAULT false,
 config JSONB NOT NULL DEFAULT '{}',secret_ref TEXT,created_by UUID REFERENCES users(id) ON DELETE SET NULL,updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),UNIQUE(organization_id,provider)
);
CREATE TABLE external_identities (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 provider TEXT NOT NULL,provider_subject TEXT NOT NULL,email TEXT NOT NULL,last_login_at TIMESTAMPTZ,UNIQUE(provider,provider_subject)
);
CREATE TABLE oauth_login_states(id UUID PRIMARY KEY DEFAULT gen_random_uuid(),provider TEXT NOT NULL,state_hash TEXT NOT NULL UNIQUE,nonce TEXT NOT NULL,redirect_path TEXT NOT NULL DEFAULT '/home',expires_at TIMESTAMPTZ NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE scim_tokens(id UUID PRIMARY KEY DEFAULT gen_random_uuid(),organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,name TEXT NOT NULL,token_hash TEXT NOT NULL UNIQUE,last_used_at TIMESTAMPTZ,expires_at TIMESTAMPTZ,created_by UUID REFERENCES users(id) ON DELETE SET NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT now());

CREATE TABLE integration_connections (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 provider TEXT NOT NULL CHECK(provider IN ('google_calendar','outlook_calendar','slack','teams','email','jira','linear','asana','notion','github','monday')),
 display_name TEXT NOT NULL,auth_type TEXT NOT NULL CHECK(auth_type IN ('oauth','webhook','api_token','smtp')),status TEXT NOT NULL DEFAULT 'disconnected' CHECK(status IN ('disconnected','connected','error','paused')),
 config JSONB NOT NULL DEFAULT '{}',secret_ref TEXT,scopes TEXT[] NOT NULL DEFAULT '{}',connected_by UUID REFERENCES users(id) ON DELETE SET NULL,
 connected_at TIMESTAMPTZ,last_tested_at TIMESTAMPTZ,last_error TEXT,created_at TIMESTAMPTZ NOT NULL DEFAULT now(),updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),UNIQUE(organization_id,provider)
);
CREATE TABLE integration_subscriptions(id UUID PRIMARY KEY DEFAULT gen_random_uuid(),connection_id UUID NOT NULL REFERENCES integration_connections(id) ON DELETE CASCADE,event_type TEXT NOT NULL,enabled BOOLEAN NOT NULL DEFAULT true,settings JSONB NOT NULL DEFAULT '{}',UNIQUE(connection_id,event_type));
CREATE TABLE integration_delivery_jobs(
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,connection_id UUID NOT NULL REFERENCES integration_connections(id) ON DELETE CASCADE,
 event_type TEXT NOT NULL,idempotency_key TEXT NOT NULL,payload JSONB NOT NULL,status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','processing','delivered','failed','dead_letter')),
 attempts INTEGER NOT NULL DEFAULT 0,next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),last_error TEXT,created_at TIMESTAMPTZ NOT NULL DEFAULT now(),delivered_at TIMESTAMPTZ,UNIQUE(connection_id,idempotency_key)
);
CREATE INDEX integration_jobs_ready_idx ON integration_delivery_jobs(status,next_attempt_at);
CREATE TABLE external_object_links(id UUID PRIMARY KEY DEFAULT gen_random_uuid(),connection_id UUID NOT NULL REFERENCES integration_connections(id) ON DELETE CASCADE,entity_type TEXT NOT NULL,entity_id UUID NOT NULL,external_id TEXT NOT NULL,external_url TEXT,last_synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),UNIQUE(connection_id,entity_type,entity_id));
CREATE TABLE enterprise_audit_events(id UUID PRIMARY KEY DEFAULT gen_random_uuid(),organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,event_type TEXT NOT NULL,provider TEXT,details JSONB NOT NULL DEFAULT '{}',created_at TIMESTAMPTZ NOT NULL DEFAULT now());

INSERT INTO departments(organization_id,name) SELECT id,'General' FROM organizations ON CONFLICT DO NOTHING;
