ALTER TABLE meeting_intelligence_runs
  ADD COLUMN IF NOT EXISTS prompt_id TEXT,
  ADD COLUMN IF NOT EXISTS prompt_version TEXT,
  ADD COLUMN IF NOT EXISTS input_tokens INTEGER,
  ADD COLUMN IF NOT EXISTS output_tokens INTEGER,
  ADD COLUMN IF NOT EXISTS latency_ms INTEGER,
  ADD COLUMN IF NOT EXISTS estimated_cost_usd NUMERIC(12,6);

ALTER TABLE live_intelligence_runs
  ADD COLUMN IF NOT EXISTS prompt_id TEXT,
  ADD COLUMN IF NOT EXISTS prompt_version TEXT,
  ADD COLUMN IF NOT EXISTS input_tokens INTEGER,
  ADD COLUMN IF NOT EXISTS output_tokens INTEGER,
  ADD COLUMN IF NOT EXISTS latency_ms INTEGER,
  ADD COLUMN IF NOT EXISTS estimated_cost_usd NUMERIC(12,6);

CREATE TABLE intelligence_human_corrections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  meeting_id UUID NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  run_id UUID REFERENCES meeting_intelligence_runs(id) ON DELETE SET NULL,
  outcome_id UUID REFERENCES meeting_outcomes(id) ON DELETE SET NULL,
  actor_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  correction_type TEXT NOT NULL CHECK(correction_type IN ('accepted','rejected','edited','human_added','attribution')),
  changed_fields TEXT[] NOT NULL DEFAULT '{}',
  model TEXT,
  prompt_version TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX intelligence_corrections_org_idx ON intelligence_human_corrections(organization_id,created_at DESC);
CREATE INDEX intelligence_corrections_run_idx ON intelligence_human_corrections(run_id,correction_type);

CREATE TABLE intelligence_evaluation_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  dataset_version TEXT NOT NULL,
  model TEXT NOT NULL,
  prompt_id TEXT NOT NULL,
  prompt_version TEXT NOT NULL,
  metrics JSONB NOT NULL,
  budgets JSONB NOT NULL,
  passed BOOLEAN NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
