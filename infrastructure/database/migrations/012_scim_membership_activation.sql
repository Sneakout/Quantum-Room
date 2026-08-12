ALTER TABLE organization_memberships ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT true;
CREATE INDEX IF NOT EXISTS organization_memberships_active_idx ON organization_memberships(organization_id,active);
