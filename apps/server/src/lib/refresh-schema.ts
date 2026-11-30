export const predecessorTrigger = `EXISTS (
  SELECT 1 FROM sqlite_master WHERE type = 'trigger'
    AND name = 'oauth_refresh_predecessor' AND tbl_name = 'oauth_tokens'
)`;

// Resolving the column also detects an unapplied migration on an empty database.
// WHERE 0 avoids reading any token data.
export const refreshSchemaQuery = `SELECT ${predecessorTrigger} AS ready
  WHERE NOT EXISTS (SELECT family_id FROM oauth_tokens WHERE 0)`;
