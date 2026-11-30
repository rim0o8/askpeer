// SQLite stores the trigger program in sqlite_master. Only the tested program
// may rotate tokens. A different program with the same name fails closed.
export const expectedTrigger = `CREATE TRIGGER oauth_refresh_predecessor AFTER UPDATE OF access_token_hash ON oauth_tokens
WHEN OLD.refresh_token_hash IS NOT NULL
BEGIN
  INSERT INTO oauth_tokens (
    access_token_hash, refresh_token_hash, family_id, client_id, user_id, scope, resource,
    access_expires_at, refresh_expires_at, revoked, created_at, last_used_at
  ) VALUES (
    OLD.access_token_hash, OLD.refresh_token_hash, NEW.family_id, OLD.client_id, OLD.user_id,
    OLD.scope, OLD.resource, OLD.access_expires_at, OLD.refresh_expires_at, 1, OLD.created_at, OLD.last_used_at
  );
END`;

export const predecessorTrigger = `EXISTS (
  SELECT 1 FROM sqlite_master WHERE type = 'trigger'
    AND name = 'oauth_refresh_predecessor' AND tbl_name = 'oauth_tokens' AND sql = '${expectedTrigger}'
)`;

// Resolving the column also detects an unapplied migration on an empty database.
// WHERE 0 avoids reading any token data.
export const refreshSchemaQuery = `SELECT ${predecessorTrigger} AS ready
  WHERE NOT EXISTS (SELECT family_id FROM oauth_tokens WHERE 0)`;
