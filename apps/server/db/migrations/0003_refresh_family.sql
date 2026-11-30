ALTER TABLE oauth_tokens ADD COLUMN family_id TEXT;
CREATE INDEX idx_oauth_tokens_family_live ON oauth_tokens(family_id) WHERE revoked = 0;

-- SQLite executes this with the replacement UPDATE, including rollback.
CREATE TRIGGER oauth_refresh_predecessor AFTER UPDATE OF access_token_hash ON oauth_tokens
WHEN OLD.refresh_token_hash IS NOT NULL AND OLD.access_token_hash <> NEW.access_token_hash
BEGIN
  INSERT INTO oauth_tokens (
    access_token_hash, refresh_token_hash, family_id, client_id, user_id, scope, resource,
    access_expires_at, refresh_expires_at, revoked, created_at, last_used_at
  ) VALUES (
    OLD.access_token_hash, OLD.refresh_token_hash, NEW.family_id, OLD.client_id, OLD.user_id,
    OLD.scope, OLD.resource, OLD.access_expires_at, OLD.refresh_expires_at, 1, OLD.created_at, OLD.last_used_at
  );
END;
