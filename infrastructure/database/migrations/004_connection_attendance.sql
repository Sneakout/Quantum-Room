CREATE UNIQUE INDEX attendance_connection_event_unique_idx
  ON attendance_events(meeting_id, user_id, connection_id, event_type)
  WHERE connection_id IS NOT NULL;
