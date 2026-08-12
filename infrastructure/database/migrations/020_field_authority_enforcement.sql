CREATE TABLE directory_field_source_priorities (
 organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,field_path TEXT NOT NULL,
 source_id UUID NOT NULL REFERENCES organization_directory_sources(id) ON DELETE CASCADE,priority INTEGER NOT NULL CHECK(priority BETWEEN 1 AND 100),
 updated_by UUID REFERENCES users(id) ON DELETE SET NULL,updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,field_path,source_id),UNIQUE(organization_id,field_path,priority)
);
INSERT INTO directory_field_source_priorities(organization_id,field_path,source_id,priority)
SELECT p.organization_id,f.field_path,p.source_id,p.priority FROM directory_provider_priorities p JOIN (VALUES
 ('identity','identity.name'),('identity','identity.email'),('employment','profile.jobTitle'),('employment','profile.employeeNumber'),
 ('employment','profile.employmentType'),('employment','profile.location'),('employment','profile.costCenter'),('employment','employment.active')
) f(domain,field_path) ON f.domain=p.data_domain ON CONFLICT DO NOTHING;
