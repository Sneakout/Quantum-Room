CREATE TABLE transcript_segments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id UUID NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  speaker_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  client_chunk_id UUID NOT NULL,
  sequence_number BIGSERIAL NOT NULL,
  start_time_ms BIGINT NOT NULL,
  end_time_ms BIGINT NOT NULL,
  text TEXT NOT NULL CHECK (char_length(text) > 0),
  language TEXT,
  confidence REAL CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 1)),
  is_final BOOLEAN NOT NULL DEFAULT true,
  provider TEXT NOT NULL DEFAULT 'openai',
  provider_model TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (meeting_id, speaker_user_id, client_chunk_id)
);

CREATE INDEX transcript_segments_meeting_order_idx
  ON transcript_segments(meeting_id, start_time_ms, sequence_number);

CREATE INDEX transcript_segments_organization_idx
  ON transcript_segments(organization_id, meeting_id);

CREATE TABLE transcription_failures (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id UUID NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_chunk_id UUID NOT NULL,
  error_code TEXT NOT NULL,
  error_message TEXT NOT NULL,
  retryable BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX transcription_failures_meeting_idx
  ON transcription_failures(meeting_id, created_at);
