CREATE TABLE api_rate_limits (
  scope TEXT NOT NULL,
  key_hash TEXT NOT NULL,
  window_started_at TIMESTAMPTZ NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 1 CHECK (request_count > 0),
  expires_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (scope, key_hash, window_started_at)
);

CREATE INDEX api_rate_limits_expiry_idx ON api_rate_limits(expires_at);

COMMENT ON TABLE api_rate_limits IS
  'Content-free, hashed counters used to throttle abusive API traffic.';
