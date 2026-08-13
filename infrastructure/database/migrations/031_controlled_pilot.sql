CREATE TYPE pilot_status AS ENUM ('setup','active','paused','completed');
CREATE TYPE pilot_agent_mode AS ENUM ('draft_only','approval_required','policy_managed');
CREATE TYPE pilot_incident_severity AS ENUM ('low','medium','high','critical');

CREATE TABLE organization_pilot_settings (
  organization_id UUID PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  status pilot_status NOT NULL DEFAULT 'setup',
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  target_participants INTEGER NOT NULL DEFAULT 10 CHECK(target_participants BETWEEN 2 AND 100),
  target_meetings INTEGER NOT NULL DEFAULT 15 CHECK(target_meetings BETWEEN 1 AND 200),
  support_contact TEXT NOT NULL DEFAULT '',
  incident_contact TEXT NOT NULL DEFAULT '',
  allow_sensitive_meetings BOOLEAN NOT NULL DEFAULT false,
  recording_enabled BOOLEAN NOT NULL DEFAULT false,
  agent_mode pilot_agent_mode NOT NULL DEFAULT 'approval_required',
  retention_days INTEGER NOT NULL DEFAULT 30 CHECK(retention_days BETWEEN 1 AND 90),
  minimum_join_success NUMERIC(5,2) NOT NULL DEFAULT 95 CHECK(minimum_join_success BETWEEN 0 AND 100),
  minimum_evidence_precision NUMERIC(5,2) NOT NULL DEFAULT 90 CHECK(minimum_evidence_precision BETWEEN 0 AND 100),
  minimum_reuse_intent NUMERIC(5,2) NOT NULL DEFAULT 70 CHECK(minimum_reuse_intent BETWEEN 0 AND 100),
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE pilot_readiness_items (
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  item_key TEXT NOT NULL,
  completed BOOLEAN NOT NULL DEFAULT false,
  completed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  completed_at TIMESTAMPTZ,
  notes TEXT NOT NULL DEFAULT '',
  PRIMARY KEY(organization_id,item_key)
);

CREATE TABLE pilot_feedback (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  meeting_id UUID REFERENCES meetings(id) ON DELETE SET NULL,
  meeting_quality INTEGER NOT NULL CHECK(meeting_quality BETWEEN 1 AND 5),
  transcript_quality INTEGER NOT NULL CHECK(transcript_quality BETWEEN 1 AND 5),
  trust_score INTEGER NOT NULL CHECK(trust_score BETWEEN 1 AND 5),
  use_again BOOLEAN NOT NULL,
  issue_category TEXT,
  comment TEXT NOT NULL DEFAULT '' CHECK(char_length(comment)<=3000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX pilot_feedback_org_created_idx ON pilot_feedback(organization_id,created_at DESC);

CREATE TABLE pilot_incidents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  reported_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  meeting_id UUID REFERENCES meetings(id) ON DELETE SET NULL,
  severity pilot_incident_severity NOT NULL,
  title TEXT NOT NULL CHECK(char_length(title) BETWEEN 4 AND 200),
  description TEXT NOT NULL CHECK(char_length(description) BETWEEN 4 AND 4000),
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','investigating','resolved')),
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX pilot_incidents_org_status_idx ON pilot_incidents(organization_id,status,severity,created_at DESC);

CREATE TABLE pilot_audit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO organization_pilot_settings(organization_id)
SELECT id FROM organizations ON CONFLICT DO NOTHING;

INSERT INTO pilot_readiness_items(organization_id,item_key)
SELECT o.id,item.key FROM organizations o CROSS JOIN (VALUES
  ('pilot_owner_named'),('participants_selected'),('consent_notice_reviewed'),
  ('retention_confirmed'),('support_channel_ready'),('incident_contact_ready'),
  ('backup_restore_verified'),('two_person_meeting_passed'),('agents_approval_only'),
  ('non_sensitive_scope_confirmed')
) AS item(key) ON CONFLICT DO NOTHING;
