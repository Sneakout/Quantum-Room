CREATE TABLE directory_provider_priorities (
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  source_id UUID NOT NULL REFERENCES organization_directory_sources(id) ON DELETE CASCADE,
  data_domain TEXT NOT NULL CHECK(data_domain IN ('identity','employment','structure','membership','manager','custom')),
  priority INTEGER NOT NULL CHECK(priority BETWEEN 1 AND 100),
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY(organization_id,source_id,data_domain),
  UNIQUE(organization_id,data_domain,priority)
);

CREATE TABLE directory_discovered_fields (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  source_id UUID NOT NULL REFERENCES organization_directory_sources(id) ON DELETE CASCADE,
  object_type TEXT NOT NULL,
  field_path TEXT NOT NULL,
  value_type TEXT NOT NULL,
  sample_values JSONB NOT NULL DEFAULT '[]',
  occurrence_count INTEGER NOT NULL DEFAULT 0,
  sensitive BOOLEAN NOT NULL DEFAULT false,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(source_id,object_type,field_path)
);

CREATE TABLE directory_mapping_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  source_id UUID NOT NULL REFERENCES organization_directory_sources(id) ON DELETE CASCADE,
  object_type TEXT NOT NULL,
  source_path TEXT NOT NULL,
  target_path TEXT NOT NULL,
  transform TEXT NOT NULL DEFAULT 'copy' CHECK(transform IN ('copy','lowercase','uppercase','trim','boolean','first','join','template','ignore')),
  transform_config JSONB NOT NULL DEFAULT '{}',
  required BOOLEAN NOT NULL DEFAULT false,
  active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(source_id,object_type,source_path,target_path)
);

CREATE TABLE directory_mapping_conflicts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL CHECK(entity_type IN ('person','unit','membership','manager')),
  entity_key TEXT NOT NULL,
  field_path TEXT NOT NULL,
  candidates JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','resolved','ignored')),
  resolution_type TEXT CHECK(resolution_type IN ('provider_priority','selected_source','manual_value','ignored')),
  resolved_source_id UUID REFERENCES organization_directory_sources(id) ON DELETE SET NULL,
  resolved_value JSONB,
  resolved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  resolved_at TIMESTAMPTZ,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(organization_id,entity_type,entity_key,field_path)
);
CREATE INDEX directory_mapping_conflicts_open_idx ON directory_mapping_conflicts(organization_id,status,last_seen_at DESC);

-- Sensible defaults: manual decisions win, then Microsoft/Google, then SCIM/import.
WITH ranked AS (
 SELECT s.organization_id,s.id,CASE s.source_type WHEN 'manual' THEN 10 WHEN 'microsoft_entra' THEN 20 WHEN 'google_workspace' THEN 30 WHEN 'scim' THEN 40 WHEN 'hris' THEN 50 ELSE 60 END AS base
 FROM organization_directory_sources s
), domains AS (SELECT unnest(ARRAY['identity','employment','structure','membership','manager','custom']) AS domain)
INSERT INTO directory_provider_priorities(organization_id,source_id,data_domain,priority)
SELECT r.organization_id,r.id,d.domain,r.base + row_number() OVER(PARTITION BY r.organization_id,d.domain,r.base ORDER BY r.id)-1 FROM ranked r CROSS JOIN domains d
ON CONFLICT DO NOTHING;

INSERT INTO directory_mapping_rules(organization_id,source_id,object_type,source_path,target_path,transform,created_by)
SELECT s.organization_id,s.id,'user',r.source_path,r.target_path,r.transform,NULL FROM organization_directory_sources s JOIN (VALUES
 ('microsoft_entra','displayName','identity.name','trim'),('microsoft_entra','mail','identity.email','lowercase'),
 ('microsoft_entra','jobTitle','profile.jobTitle','trim'),('microsoft_entra','officeLocation','profile.location','trim'),
 ('microsoft_entra','employeeId','profile.employeeNumber','trim'),('microsoft_entra','employeeType','profile.employmentType','trim'),
 ('google_workspace','name.fullName','identity.name','trim'),('google_workspace','primaryEmail','identity.email','lowercase'),
 ('google_workspace','organizations.0.title','profile.jobTitle','trim'),('google_workspace','organizations.0.location','profile.location','trim'),
 ('google_workspace','organizations.0.costCenter','profile.costCenter','trim')
) AS r(source_type,source_path,target_path,transform) ON r.source_type=s.source_type ON CONFLICT DO NOTHING;
