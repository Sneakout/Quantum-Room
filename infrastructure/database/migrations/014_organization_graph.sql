CREATE TABLE organization_directory_sources (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  source_type TEXT NOT NULL CHECK(source_type IN ('manual','google_workspace','microsoft_entra','scim','hris','import')),
  display_name TEXT NOT NULL,
  external_tenant_id TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','paused','error','disconnected')),
  authoritative_fields TEXT[] NOT NULL DEFAULT '{}',
  last_synced_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(organization_id,source_type,display_name)
);

CREATE TABLE organization_unit_kinds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  key TEXT NOT NULL CHECK(key ~ '^[a-z][a-z0-9_]{1,49}$'),
  label TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  icon TEXT NOT NULL DEFAULT '○',
  is_system BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(organization_id,key)
);

CREATE TABLE organization_units (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  kind_id UUID NOT NULL REFERENCES organization_unit_kinds(id) ON DELETE RESTRICT,
  parent_unit_id UUID REFERENCES organization_units(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','archived')),
  effective_from TIMESTAMPTZ NOT NULL DEFAULT now(),
  effective_until TIMESTAMPTZ,
  source_id UUID REFERENCES organization_directory_sources(id) ON DELETE SET NULL,
  metadata JSONB NOT NULL DEFAULT '{}',
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK(effective_until IS NULL OR effective_until>effective_from)
);
CREATE INDEX organization_units_tree_idx ON organization_units(organization_id,parent_unit_id,status);
CREATE UNIQUE INDEX organization_units_active_name_idx ON organization_units(organization_id,kind_id,lower(name)) WHERE status='active';

CREATE TABLE organization_unit_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  unit_id UUID NOT NULL REFERENCES organization_units(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  kind_id UUID NOT NULL REFERENCES organization_unit_kinds(id) ON DELETE RESTRICT,
  parent_unit_id UUID REFERENCES organization_units(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK(status IN ('active','archived')),
  effective_from TIMESTAMPTZ NOT NULL,
  effective_until TIMESTAMPTZ,
  source_id UUID REFERENCES organization_directory_sources(id) ON DELETE SET NULL,
  changed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  change_reason TEXT NOT NULL DEFAULT '',
  snapshot JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK(effective_until IS NULL OR effective_until>effective_from)
);
CREATE INDEX organization_unit_versions_time_idx ON organization_unit_versions(unit_id,effective_from DESC);

CREATE TABLE organization_unit_references (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  unit_id UUID NOT NULL REFERENCES organization_units(id) ON DELETE CASCADE,
  source_id UUID NOT NULL REFERENCES organization_directory_sources(id) ON DELETE CASCADE,
  external_type TEXT NOT NULL,
  external_id TEXT NOT NULL,
  raw_data JSONB NOT NULL DEFAULT '{}',
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(source_id,external_type,external_id)
);

CREATE TABLE organization_unit_memberships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  unit_id UUID NOT NULL REFERENCES organization_units(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  membership_role TEXT NOT NULL DEFAULT 'member',
  is_primary BOOLEAN NOT NULL DEFAULT false,
  effective_from TIMESTAMPTZ NOT NULL DEFAULT now(),
  effective_until TIMESTAMPTZ,
  source_id UUID REFERENCES organization_directory_sources(id) ON DELETE SET NULL,
  external_id TEXT,
  metadata JSONB NOT NULL DEFAULT '{}',
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK(effective_until IS NULL OR effective_until>effective_from)
);
CREATE UNIQUE INDEX organization_unit_memberships_current_idx ON organization_unit_memberships(unit_id,user_id,membership_role) WHERE effective_until IS NULL;
CREATE INDEX organization_unit_memberships_person_time_idx ON organization_unit_memberships(organization_id,user_id,effective_from DESC);

CREATE TABLE organization_reporting_relationships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  manager_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  report_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  relationship_type TEXT NOT NULL DEFAULT 'manager' CHECK(relationship_type IN ('manager','dotted_line','mentor','functional_lead')),
  effective_from TIMESTAMPTZ NOT NULL DEFAULT now(),
  effective_until TIMESTAMPTZ,
  source_id UUID REFERENCES organization_directory_sources(id) ON DELETE SET NULL,
  external_id TEXT,
  metadata JSONB NOT NULL DEFAULT '{}',
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK(manager_user_id<>report_user_id),
  CHECK(effective_until IS NULL OR effective_until>effective_from)
);
CREATE UNIQUE INDEX organization_reporting_current_idx ON organization_reporting_relationships(organization_id,report_user_id,relationship_type) WHERE effective_until IS NULL;
CREATE INDEX organization_reporting_manager_time_idx ON organization_reporting_relationships(organization_id,manager_user_id,effective_from DESC);

CREATE TABLE organization_employee_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  job_title TEXT,
  employee_number TEXT,
  employment_type TEXT,
  employment_status TEXT NOT NULL DEFAULT 'active',
  location TEXT,
  timezone TEXT,
  cost_center TEXT,
  attributes JSONB NOT NULL DEFAULT '{}',
  effective_from TIMESTAMPTZ NOT NULL DEFAULT now(),
  effective_until TIMESTAMPTZ,
  source_id UUID REFERENCES organization_directory_sources(id) ON DELETE SET NULL,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK(effective_until IS NULL OR effective_until>effective_from)
);
CREATE UNIQUE INDEX organization_employee_profiles_current_idx ON organization_employee_profiles(organization_id,user_id) WHERE effective_until IS NULL;

CREATE TABLE organization_graph_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  source_id UUID REFERENCES organization_directory_sources(id) ON DELETE SET NULL,
  entity_type TEXT NOT NULL,
  entity_id UUID,
  event_type TEXT NOT NULL,
  effective_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  before_value JSONB,
  after_value JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX organization_graph_events_timeline_idx ON organization_graph_events(organization_id,effective_at DESC);

-- Every organization starts with flexible built-in unit kinds and a manual source.
INSERT INTO organization_directory_sources(organization_id,source_type,display_name,authoritative_fields)
SELECT id,'manual','Quantum Room',ARRAY[]::text[] FROM organizations ON CONFLICT DO NOTHING;
INSERT INTO organization_unit_kinds(organization_id,key,label,icon,is_system)
SELECT o.id,k.key,k.label,k.icon,true FROM organizations o CROSS JOIN (VALUES
 ('department','Department','▦'),('team','Team','○'),('division','Division','◇'),('business_unit','Business unit','◫'),
 ('region','Region','⌖'),('squad','Squad','◌'),('chapter','Chapter','◎'),('project','Project','↗')
) AS k(key,label,icon) ON CONFLICT DO NOTHING;

-- Preserve existing departments and teams as graph units with external references.
WITH created AS (
 INSERT INTO organization_units(organization_id,kind_id,name,parent_unit_id,source_id,effective_from,metadata)
 SELECT d.organization_id,k.id,d.name,NULL,s.id,d.created_at,jsonb_build_object('migratedFrom','department','legacyId',d.id)
 FROM departments d JOIN organization_unit_kinds k ON k.organization_id=d.organization_id AND k.key='department'
 JOIN organization_directory_sources s ON s.organization_id=d.organization_id AND s.source_type='manual' AND s.display_name='Quantum Room'
 ON CONFLICT DO NOTHING RETURNING id,organization_id,metadata,kind_id,parent_unit_id,name,description,status,effective_from,source_id
)
INSERT INTO organization_unit_versions(unit_id,organization_id,kind_id,parent_unit_id,name,description,status,effective_from,source_id,change_reason,snapshot)
SELECT id,organization_id,kind_id,parent_unit_id,name,description,status,effective_from,source_id,'Migrated from department',metadata FROM created;

INSERT INTO organization_unit_references(unit_id,source_id,external_type,external_id)
SELECT ou.id,ou.source_id,'legacy_department',d.id::text FROM departments d JOIN organization_units ou ON ou.organization_id=d.organization_id AND ou.metadata->>'legacyId'=d.id::text
ON CONFLICT DO NOTHING;

UPDATE organization_units child SET parent_unit_id=parent_ref.unit_id
FROM departments d JOIN organization_unit_references child_ref ON child_ref.external_type='legacy_department' AND child_ref.external_id=d.id::text
JOIN organization_unit_references parent_ref ON parent_ref.external_type='legacy_department' AND parent_ref.external_id=d.parent_id::text
WHERE child.id=child_ref.unit_id;
UPDATE organization_unit_versions v SET parent_unit_id=u.parent_unit_id FROM organization_units u WHERE v.unit_id=u.id AND v.effective_until IS NULL;

WITH created AS (
 INSERT INTO organization_units(organization_id,kind_id,name,parent_unit_id,source_id,effective_from,metadata)
 SELECT t.organization_id,k.id,t.name,parent.id,s.id,t.created_at,jsonb_build_object('migratedFrom','team','legacyId',t.id)
 FROM teams t JOIN organization_unit_kinds k ON k.organization_id=t.organization_id AND k.key='team'
 JOIN organization_directory_sources s ON s.organization_id=t.organization_id AND s.source_type='manual' AND s.display_name='Quantum Room'
 LEFT JOIN organization_unit_references dr ON dr.external_type='legacy_department' AND dr.external_id=t.department_id::text
 LEFT JOIN organization_units parent ON parent.id=dr.unit_id
 ON CONFLICT DO NOTHING RETURNING id,organization_id,metadata,kind_id,parent_unit_id,name,description,status,effective_from,source_id
)
INSERT INTO organization_unit_versions(unit_id,organization_id,kind_id,parent_unit_id,name,description,status,effective_from,source_id,change_reason,snapshot)
SELECT id,organization_id,kind_id,parent_unit_id,name,description,status,effective_from,source_id,'Migrated from team',metadata FROM created;

INSERT INTO organization_unit_references(unit_id,source_id,external_type,external_id)
SELECT ou.id,ou.source_id,'legacy_team',t.id::text FROM teams t JOIN organization_units ou ON ou.organization_id=t.organization_id AND ou.metadata->>'legacyId'=t.id::text
ON CONFLICT DO NOTHING;

INSERT INTO organization_unit_memberships(organization_id,unit_id,user_id,membership_role,effective_from,source_id,metadata)
SELECT t.organization_id,r.unit_id,tm.user_id,CASE WHEN tm.is_lead THEN 'lead' ELSE 'member' END,t.created_at,ou.source_id,jsonb_build_object('migratedFrom','team_membership')
FROM team_memberships tm JOIN teams t ON t.id=tm.team_id JOIN organization_unit_references r ON r.external_type='legacy_team' AND r.external_id=t.id::text JOIN organization_units ou ON ou.id=r.unit_id
ON CONFLICT DO NOTHING;

INSERT INTO organization_graph_events(organization_id,source_id,entity_type,entity_id,event_type,effective_at,after_value)
SELECT organization_id,source_id,'unit',id,'unit.migrated',effective_from,jsonb_build_object('name',name,'status',status) FROM organization_units;
