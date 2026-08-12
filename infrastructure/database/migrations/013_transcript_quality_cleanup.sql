-- Remove known prompt/interface hallucinations produced by the original chunk pipeline.
DELETE FROM transcript_segments ts
USING meetings m
WHERE ts.meeting_id=m.id AND (
  lower(ts.text) LIKE '%internal team meeting titled%'
  OR lower(trim(ts.text)) IN (
    'transcription is listening',
    'live transcription is listening',
    'waiting for microphone audio',
    'transcribing the latest speech'
  )
  OR lower(trim(regexp_replace(ts.text,'^(context\s*:\s*|#+\s*)','','i')))=lower(trim(m.title))
  OR (char_length(trim(m.agenda))>2 AND lower(trim(regexp_replace(ts.text,'^(context\s*:\s*|#+\s*)','','i')))=lower(trim(m.agenda)))
);

-- Legacy clients stored Unix epoch milliseconds. Convert them to meeting-relative time.
UPDATE transcript_segments ts
SET start_time_ms=GREATEST(0,ts.start_time_ms-(EXTRACT(EPOCH FROM COALESCE(m.actual_start,m.scheduled_start))*1000)::bigint),
    end_time_ms=GREATEST(1,ts.end_time_ms-(EXTRACT(EPOCH FROM COALESCE(m.actual_start,m.scheduled_start))*1000)::bigint),
    updated_at=now()
FROM meetings m
WHERE ts.meeting_id=m.id AND ts.start_time_ms>1000000000000;

CREATE INDEX IF NOT EXISTS transcription_failures_quality_idx
ON transcription_failures(meeting_id,error_code,created_at DESC);
