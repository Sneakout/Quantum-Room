CREATE TYPE recording_status AS ENUM ('starting','recording','stopping','processing','ready','failed','deleted');
CREATE TYPE meeting_consent_kind AS ENUM ('transcription','recording');

ALTER TABLE meeting_consents ADD COLUMN IF NOT EXISTS consent_kind meeting_consent_kind NOT NULL DEFAULT 'transcription';
ALTER TABLE meeting_consents DROP CONSTRAINT IF EXISTS meeting_consents_meeting_id_user_id_policy_version_key;
CREATE UNIQUE INDEX IF NOT EXISTS meeting_consents_unique_kind ON meeting_consents(meeting_id,user_id,policy_version,consent_kind);
ALTER TABLE meetings ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE meetings ADD COLUMN IF NOT EXISTS deleted_by UUID REFERENCES users(id) ON DELETE SET NULL;

CREATE TABLE organization_governance_policies (
  organization_id UUID PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  policy_version TEXT NOT NULL DEFAULT 'v2',
  recording_enabled BOOLEAN NOT NULL DEFAULT true,
  transcription_enabled BOOLEAN NOT NULL DEFAULT true,
  retention_days INTEGER NOT NULL DEFAULT 90 CHECK (retention_days BETWEEN 1 AND 3650),
  download_role membership_role NOT NULL DEFAULT 'host',
  export_enabled BOOLEAN NOT NULL DEFAULT true,
  sensitive_data_mode BOOLEAN NOT NULL DEFAULT false,
  encryption_mode TEXT NOT NULL DEFAULT 'provider_managed' CHECK (encryption_mode IN ('provider_managed','customer_managed')),
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE meeting_recordings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), meeting_id UUID NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  started_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT, stopped_by UUID REFERENCES users(id) ON DELETE SET NULL,
  egress_id TEXT UNIQUE, status recording_status NOT NULL DEFAULT 'starting', storage_key TEXT,
  playback_url TEXT, duration_seconds INTEGER, size_bytes BIGINT, error_message TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(), stopped_at TIMESTAMPTZ, ready_at TIMESTAMPTZ, deleted_at TIMESTAMPTZ
);
CREATE INDEX meeting_recordings_meeting_idx ON meeting_recordings(meeting_id,started_at DESC);

CREATE TABLE meeting_legal_holds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), meeting_id UUID NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  reason TEXT NOT NULL CHECK (char_length(reason) BETWEEN 4 AND 1000), created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), released_by UUID REFERENCES users(id) ON DELETE SET NULL, released_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX active_meeting_legal_hold ON meeting_legal_holds(meeting_id) WHERE released_at IS NULL;

CREATE TABLE meeting_access_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), meeting_id UUID NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL, resource_type TEXT NOT NULL, action TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb, occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX meeting_access_history_idx ON meeting_access_events(meeting_id,occurred_at DESC);

INSERT INTO organization_governance_policies(organization_id)
SELECT id FROM organizations ON CONFLICT DO NOTHING;
