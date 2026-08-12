ALTER TYPE outcome_status ADD VALUE IF NOT EXISTS 'cancelled';

ALTER TABLE meeting_outcomes ADD COLUMN IF NOT EXISTS at_risk BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE meeting_outcomes ADD COLUMN IF NOT EXISTS risk_reason TEXT;
ALTER TABLE meeting_outcomes ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;
ALTER TABLE meeting_outcomes ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;
ALTER TABLE meeting_outcomes ADD COLUMN IF NOT EXISTS last_activity_at TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE TABLE action_comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), outcome_id UUID NOT NULL REFERENCES meeting_outcomes(id) ON DELETE CASCADE,
  author_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT, body TEXT NOT NULL CHECK(char_length(body) BETWEEN 1 AND 4000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), edited_at TIMESTAMPTZ
);
CREATE INDEX action_comments_outcome_idx ON action_comments(outcome_id,created_at);

CREATE TABLE action_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), outcome_id UUID NOT NULL REFERENCES meeting_outcomes(id) ON DELETE CASCADE,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL, event_type TEXT NOT NULL,
  before_value JSONB, after_value JSONB, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX action_history_outcome_idx ON action_history(outcome_id,created_at DESC);

CREATE TABLE action_carry_forwards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), outcome_id UUID NOT NULL REFERENCES meeting_outcomes(id) ON DELETE CASCADE,
  source_meeting_id UUID NOT NULL REFERENCES meetings(id) ON DELETE CASCADE, target_meeting_id UUID NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  carried_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT, note TEXT NOT NULL DEFAULT '', created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(outcome_id,target_meeting_id)
);

CREATE TABLE reminder_preferences (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, cadence TEXT NOT NULL DEFAULT 'daily' CHECK(cadence IN ('off','daily','weekly')),
  remind_overdue BOOLEAN NOT NULL DEFAULT true, escalate_after_days INTEGER NOT NULL DEFAULT 3 CHECK(escalate_after_days BETWEEN 1 AND 90),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE action_reminder_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), outcome_id UUID NOT NULL REFERENCES meeting_outcomes(id) ON DELETE CASCADE,
  recipient_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE, reminder_type TEXT NOT NULL,
  delivery_channel TEXT NOT NULL DEFAULT 'in_app', status TEXT NOT NULL DEFAULT 'queued', created_at TIMESTAMPTZ NOT NULL DEFAULT now(), delivered_at TIMESTAMPTZ
);
CREATE INDEX reminder_recipient_idx ON action_reminder_events(recipient_user_id,status,created_at DESC);

CREATE OR REPLACE FUNCTION record_action_history() RETURNS trigger AS $$
BEGIN
  IF TG_OP='INSERT' THEN INSERT INTO action_history(outcome_id,event_type,after_value) VALUES(NEW.id,'created',to_jsonb(NEW));
  ELSIF to_jsonb(OLD) IS DISTINCT FROM to_jsonb(NEW) THEN INSERT INTO action_history(outcome_id,event_type,before_value,after_value) VALUES(NEW.id,'changed',to_jsonb(OLD),to_jsonb(NEW));
  END IF; RETURN NEW;
END; $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS meeting_outcome_history_trigger ON meeting_outcomes;
CREATE TRIGGER meeting_outcome_history_trigger AFTER INSERT OR UPDATE ON meeting_outcomes FOR EACH ROW EXECUTE FUNCTION record_action_history();
