ALTER TABLE meeting_guest_links
  ADD COLUMN meeting_code TEXT,
  ADD COLUMN require_passcode BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN passcode_version INTEGER NOT NULL DEFAULT 1;

WITH numbered AS (
  SELECT meeting_id, row_number() OVER (ORDER BY created_at, meeting_id) AS sequence
  FROM meeting_guest_links
)
UPDATE meeting_guest_links gl
SET meeting_code = (700000000 + numbered.sequence)::text
FROM numbered
WHERE numbered.meeting_id = gl.meeting_id;

ALTER TABLE meeting_guest_links
  ALTER COLUMN meeting_code SET NOT NULL,
  ADD CONSTRAINT meeting_guest_links_meeting_code_unique UNIQUE (meeting_code),
  ADD CONSTRAINT meeting_guest_links_meeting_code_format CHECK (meeting_code ~ '^[0-9]{9}$'),
  ADD CONSTRAINT meeting_guest_links_passcode_version_positive CHECK (passcode_version > 0);
