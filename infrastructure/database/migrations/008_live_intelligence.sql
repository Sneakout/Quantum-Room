CREATE TYPE live_intelligence_type AS ENUM ('topic','decision','action','question','risk','unresolved');
CREATE TYPE live_intelligence_status AS ENUM ('forming','confirmed','dismissed','reopened','completed');
CREATE TYPE evidence_stance AS ENUM ('supports','conflicts','ambiguous');

CREATE TABLE transcript_audio_chunks (
  transcript_segment_id UUID PRIMARY KEY REFERENCES transcript_segments(id) ON DELETE CASCADE,
  meeting_id UUID NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  mime_type TEXT NOT NULL, audio BYTEA NOT NULL, size_bytes INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE live_intelligence_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), meeting_id UUID NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE, type live_intelligence_type NOT NULL,
  title TEXT NOT NULL CHECK(char_length(title) BETWEEN 2 AND 240), details TEXT NOT NULL DEFAULT '',
  confidence REAL NOT NULL CHECK(confidence BETWEEN 0 AND 1), status live_intelligence_status NOT NULL DEFAULT 'forming',
  owner_user_id UUID REFERENCES users(id) ON DELETE SET NULL, due_date DATE, ownership_status TEXT CHECK(ownership_status IN ('pending','accepted','declined')),
  detected_at TIMESTAMPTZ NOT NULL DEFAULT now(), confirmed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  confirmed_at TIMESTAMPTZ, updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX live_intelligence_meeting_idx ON live_intelligence_items(meeting_id,status,detected_at DESC);

CREATE TABLE live_intelligence_evidence (
  item_id UUID NOT NULL REFERENCES live_intelligence_items(id) ON DELETE CASCADE,
  transcript_segment_id UUID NOT NULL REFERENCES transcript_segments(id) ON DELETE RESTRICT,
  stance evidence_stance NOT NULL DEFAULT 'supports', explanation TEXT NOT NULL DEFAULT '',
  PRIMARY KEY(item_id,transcript_segment_id)
);

CREATE TABLE transcript_attribution_corrections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), transcript_segment_id UUID NOT NULL REFERENCES transcript_segments(id) ON DELETE CASCADE,
  meeting_id UUID NOT NULL REFERENCES meetings(id) ON DELETE CASCADE, previous_speaker_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  corrected_speaker_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT, corrected_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  reason TEXT NOT NULL DEFAULT '', corrected_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE live_intelligence_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), meeting_id UUID NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  requested_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT, transcript_fingerprint TEXT NOT NULL,
  status intelligence_run_status NOT NULL DEFAULT 'processing', model TEXT NOT NULL, error_message TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(), completed_at TIMESTAMPTZ,
  UNIQUE(meeting_id,transcript_fingerprint)
);
