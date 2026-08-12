CREATE TYPE intelligence_run_status AS ENUM ('processing', 'completed', 'failed');
CREATE TYPE outcome_type AS ENUM ('decision', 'action', 'question', 'risk');
CREATE TYPE outcome_status AS ENUM ('draft', 'confirmed', 'rejected', 'completed');

CREATE TABLE meeting_intelligence_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id UUID NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  requested_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  status intelligence_run_status NOT NULL DEFAULT 'processing',
  model TEXT NOT NULL,
  transcript_fingerprint TEXT NOT NULL,
  error_message TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX intelligence_runs_meeting_idx
  ON meeting_intelligence_runs(meeting_id, started_at DESC);

CREATE TABLE meeting_summaries (
  meeting_id UUID PRIMARY KEY REFERENCES meetings(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  run_id UUID NOT NULL REFERENCES meeting_intelligence_runs(id) ON DELETE CASCADE,
  summary_text TEXT NOT NULL,
  status outcome_status NOT NULL DEFAULT 'draft',
  confirmed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  confirmed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE meeting_outcomes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id UUID NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  run_id UUID NOT NULL REFERENCES meeting_intelligence_runs(id) ON DELETE CASCADE,
  type outcome_type NOT NULL,
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 2 AND 240),
  details TEXT NOT NULL DEFAULT '',
  owner_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  owner_name TEXT,
  due_date DATE,
  confidence REAL NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  status outcome_status NOT NULL DEFAULT 'draft',
  sort_order INTEGER NOT NULL DEFAULT 0,
  confirmed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  confirmed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX meeting_outcomes_meeting_idx
  ON meeting_outcomes(meeting_id, status, sort_order);
CREATE INDEX meeting_outcomes_org_type_idx
  ON meeting_outcomes(organization_id, type, status, created_at DESC);

CREATE TABLE meeting_outcome_evidence (
  outcome_id UUID NOT NULL REFERENCES meeting_outcomes(id) ON DELETE CASCADE,
  transcript_segment_id UUID NOT NULL REFERENCES transcript_segments(id) ON DELETE RESTRICT,
  PRIMARY KEY (outcome_id, transcript_segment_id)
);

CREATE TABLE meeting_intelligence_revisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id UUID NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  outcome_id UUID REFERENCES meeting_outcomes(id) ON DELETE SET NULL,
  actor_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  change_type TEXT NOT NULL,
  before_value JSONB,
  after_value JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
