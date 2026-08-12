ALTER TYPE participant_role ADD VALUE IF NOT EXISTS 'cohost';

CREATE TYPE join_request_status AS ENUM ('pending', 'admitted', 'rejected');
CREATE TYPE sharing_permission AS ENUM ('everyone', 'host_only');

CREATE TABLE meeting_moderation_settings (
  meeting_id UUID PRIMARY KEY REFERENCES meetings(id) ON DELETE CASCADE,
  waiting_room_enabled BOOLEAN NOT NULL DEFAULT true,
  is_locked BOOLEAN NOT NULL DEFAULT false,
  screen_sharing sharing_permission NOT NULL DEFAULT 'everyone',
  participant_microphones_enabled BOOLEAN NOT NULL DEFAULT true,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE meeting_join_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id UUID NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status join_request_status NOT NULL DEFAULT 'pending',
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_by UUID REFERENCES users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  UNIQUE (meeting_id, user_id)
);

CREATE INDEX meeting_join_requests_pending_idx
  ON meeting_join_requests(meeting_id, status, requested_at);

INSERT INTO meeting_moderation_settings (meeting_id)
SELECT id FROM meetings ON CONFLICT DO NOTHING;
