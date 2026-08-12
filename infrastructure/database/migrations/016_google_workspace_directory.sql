CREATE TABLE google_workspace_connections (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 source_id UUID NOT NULL UNIQUE REFERENCES organization_directory_sources(id) ON DELETE CASCADE,
 customer_id TEXT NOT NULL DEFAULT 'my_customer', primary_domain TEXT NOT NULL, delegated_admin_email TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'connected' CHECK(status IN ('connected','syncing','error','paused','disconnected')),
 custom_schema_names TEXT[] NOT NULL DEFAULT '{}', sync_org_units BOOLEAN NOT NULL DEFAULT true, sync_groups BOOLEAN NOT NULL DEFAULT true,
 last_reconciled_at TIMESTAMPTZ,last_error TEXT,created_by UUID REFERENCES users(id) ON DELETE SET NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT now(),updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 UNIQUE(organization_id,primary_domain)
);
CREATE TABLE google_workspace_sync_runs (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),connection_id UUID NOT NULL REFERENCES google_workspace_connections(id) ON DELETE CASCADE,
 organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,requested_by UUID REFERENCES users(id) ON DELETE SET NULL,
 mode TEXT NOT NULL CHECK(mode IN ('preview','reconcile')),status TEXT NOT NULL DEFAULT 'running' CHECK(status IN ('running','completed','failed')),
 counters JSONB NOT NULL DEFAULT '{}',error TEXT,started_at TIMESTAMPTZ NOT NULL DEFAULT now(),completed_at TIMESTAMPTZ
);
CREATE TABLE google_workspace_objects (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),connection_id UUID NOT NULL REFERENCES google_workspace_connections(id) ON DELETE CASCADE,
 organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,object_type TEXT NOT NULL CHECK(object_type IN ('user','org_unit','group')),
 external_id TEXT NOT NULL,display_name TEXT NOT NULL DEFAULT '',payload JSONB NOT NULL DEFAULT '{}',payload_hash TEXT NOT NULL,
 deleted_at TIMESTAMPTZ,first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),UNIQUE(connection_id,object_type,external_id)
);
CREATE TABLE google_workspace_group_memberships (
 connection_id UUID NOT NULL REFERENCES google_workspace_connections(id) ON DELETE CASCADE,parent_group_id TEXT NOT NULL,member_external_id TEXT NOT NULL,
 member_type TEXT NOT NULL CHECK(member_type IN ('USER','GROUP','CUSTOMER')),role TEXT NOT NULL DEFAULT 'MEMBER',first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),removed_at TIMESTAMPTZ,
 PRIMARY KEY(connection_id,parent_group_id,member_external_id)
);
CREATE TABLE google_workspace_group_edges (
 connection_id UUID NOT NULL REFERENCES google_workspace_connections(id) ON DELETE CASCADE,parent_unit_id UUID NOT NULL REFERENCES organization_units(id) ON DELETE CASCADE,
 child_unit_id UUID NOT NULL REFERENCES organization_units(id) ON DELETE CASCADE,effective_from TIMESTAMPTZ NOT NULL DEFAULT now(),effective_until TIMESTAMPTZ,
 PRIMARY KEY(connection_id,parent_unit_id,child_unit_id,effective_from),CHECK(parent_unit_id<>child_unit_id)
);
INSERT INTO organization_unit_kinds(organization_id,key,label,icon,is_system)
SELECT o.id,k.key,k.label,k.icon,true FROM organizations o CROSS JOIN (VALUES ('organizational_unit','Organizational unit','▦'),('google_group','Google group','○')) AS k(key,label,icon) ON CONFLICT DO NOTHING;
