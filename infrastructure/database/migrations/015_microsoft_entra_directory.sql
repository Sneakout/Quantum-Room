CREATE TABLE entra_directory_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  source_id UUID NOT NULL REFERENCES organization_directory_sources(id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL,
  tenant_name TEXT NOT NULL DEFAULT 'Microsoft Entra',
  status TEXT NOT NULL DEFAULT 'connected' CHECK(status IN ('pending','connected','syncing','error','paused','disconnected')),
  client_id TEXT,
  consented_by UUID REFERENCES users(id) ON DELETE SET NULL,
  consented_at TIMESTAMPTZ,
  extension_fields TEXT[] NOT NULL DEFAULT '{}',
  sync_managers BOOLEAN NOT NULL DEFAULT true,
  sync_groups BOOLEAN NOT NULL DEFAULT true,
  last_full_sync_at TIMESTAMPTZ,
  last_delta_sync_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(organization_id,tenant_id),
  UNIQUE(source_id)
);

CREATE TABLE entra_oauth_states (
  state_hash TEXT PRIMARY KEY,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  return_path TEXT NOT NULL DEFAULT '/admin/hierarchy/entra',
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE entra_sync_cursors (
  connection_id UUID NOT NULL REFERENCES entra_directory_connections(id) ON DELETE CASCADE,
  resource_type TEXT NOT NULL CHECK(resource_type IN ('users','groups')),
  delta_link TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY(connection_id,resource_type)
);

CREATE TABLE entra_sync_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_id UUID NOT NULL REFERENCES entra_directory_connections(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  requested_by UUID REFERENCES users(id) ON DELETE SET NULL,
  mode TEXT NOT NULL CHECK(mode IN ('full','delta','reconcile','preview')),
  status TEXT NOT NULL DEFAULT 'running' CHECK(status IN ('running','completed','failed')),
  counters JSONB NOT NULL DEFAULT '{}',
  error TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ
);
CREATE INDEX entra_sync_runs_connection_idx ON entra_sync_runs(connection_id,started_at DESC);

CREATE TABLE entra_directory_objects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_id UUID NOT NULL REFERENCES entra_directory_connections(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  object_type TEXT NOT NULL CHECK(object_type IN ('user','group','team')),
  external_id TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  payload JSONB NOT NULL DEFAULT '{}',
  payload_hash TEXT NOT NULL,
  deleted_at TIMESTAMPTZ,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(connection_id,object_type,external_id)
);
CREATE INDEX entra_directory_objects_active_idx ON entra_directory_objects(connection_id,object_type) WHERE deleted_at IS NULL;

CREATE TABLE entra_group_memberships (
  connection_id UUID NOT NULL REFERENCES entra_directory_connections(id) ON DELETE CASCADE,
  group_external_id TEXT NOT NULL,
  member_external_id TEXT NOT NULL,
  member_type TEXT NOT NULL DEFAULT 'user',
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  removed_at TIMESTAMPTZ,
  PRIMARY KEY(connection_id,group_external_id,member_external_id)
);

CREATE TABLE organization_person_references (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_id UUID NOT NULL REFERENCES organization_directory_sources(id) ON DELETE CASCADE,
  external_id TEXT NOT NULL,
  external_principal TEXT,
  raw_data JSONB NOT NULL DEFAULT '{}',
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(source_id,external_id)
);

CREATE TABLE entra_sync_issues (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_id UUID NOT NULL REFERENCES entra_directory_connections(id) ON DELETE CASCADE,
  run_id UUID REFERENCES entra_sync_runs(id) ON DELETE CASCADE,
  severity TEXT NOT NULL CHECK(severity IN ('info','warning','error')),
  object_type TEXT,
  external_id TEXT,
  code TEXT NOT NULL,
  message TEXT NOT NULL,
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO organization_unit_kinds(organization_id,key,label,icon,is_system)
SELECT o.id,k.key,k.label,k.icon,true FROM organizations o CROSS JOIN (VALUES
 ('microsoft_365_group','Microsoft 365 group','▦'),('security_group','Security group','◇')
) AS k(key,label,icon) ON CONFLICT DO NOTHING;
