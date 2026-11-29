-- Optional infrastructure migration; not enabled by the local runtime.
CREATE TABLE IF NOT EXISTS vas_runtime_sessions (
  token_digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  user_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  credential_digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  expires_at_ms BIGINT UNSIGNED NOT NULL,
  INDEX vas_sessions_expiry (expires_at_ms),
  INDEX vas_sessions_user (user_id)
) ENGINE=InnoDB;
