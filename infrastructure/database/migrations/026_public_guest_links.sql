CREATE TABLE meeting_guest_links (
  meeting_id UUID PRIMARY KEY REFERENCES meetings(id) ON DELETE CASCADE,
  public_id UUID NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  enabled BOOLEAN NOT NULL DEFAULT true,
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO meeting_guest_links (meeting_id, created_by)
SELECT id, host_id FROM meetings
ON CONFLICT (meeting_id) DO NOTHING;

CREATE TABLE meeting_guest_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id UUID NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL CHECK (char_length(display_name) BETWEEN 2 AND 80),
  token_hash TEXT NOT NULL UNIQUE,
  status join_request_status NOT NULL DEFAULT 'pending',
  transcription_consented_at TIMESTAMPTZ NOT NULL,
  recording_consented_at TIMESTAMPTZ,
  policy_version TEXT NOT NULL,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  admitted_at TIMESTAMPTZ,
  rejected_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX meeting_guest_sessions_pending_idx
  ON meeting_guest_sessions(meeting_id, status, requested_at);
CREATE INDEX meeting_guest_sessions_expiry_idx
  ON meeting_guest_sessions(expires_at);

ALTER TABLE transcript_segments
  ALTER COLUMN speaker_user_id DROP NOT NULL,
  ADD COLUMN speaker_guest_session_id UUID REFERENCES meeting_guest_sessions(id) ON DELETE RESTRICT,
  ADD CONSTRAINT transcript_segments_one_speaker CHECK (
    num_nonnulls(speaker_user_id, speaker_guest_session_id) = 1
  );

CREATE UNIQUE INDEX transcript_segments_guest_chunk_idx
  ON transcript_segments(meeting_id, speaker_guest_session_id, client_chunk_id)
  WHERE speaker_guest_session_id IS NOT NULL;

ALTER TABLE transcription_failures
  ALTER COLUMN user_id DROP NOT NULL,
  ADD COLUMN guest_session_id UUID REFERENCES meeting_guest_sessions(id) ON DELETE CASCADE,
  ADD CONSTRAINT transcription_failures_one_actor CHECK (
    num_nonnulls(user_id, guest_session_id) = 1
  );

CREATE TABLE meeting_guest_attendance_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id UUID NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  guest_session_id UUID NOT NULL REFERENCES meeting_guest_sessions(id) ON DELETE CASCADE,
  event_type attendance_event_type NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  connection_id TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX meeting_guest_attendance_idx
  ON meeting_guest_attendance_events(meeting_id, guest_session_id, occurred_at);

INSERT INTO meeting_audit_events(meeting_id, actor_user_id, event_type, details)
SELECT id, host_id, 'guest_link.enabled', jsonb_build_object('default', true)
FROM meetings;
