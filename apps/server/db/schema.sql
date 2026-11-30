CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  github_id INTEGER UNIQUE NOT NULL,
  github_login TEXT UNIQUE NOT NULL COLLATE NOCASE,
  display_name TEXT,
  avatar_url TEXT,
  encrypted_github_token TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  recovery_key_hash TEXT,
  active_session_id TEXT,
  last_seen_at TEXT,
  auth_method TEXT NOT NULL DEFAULT 'github'
);

CREATE TABLE IF NOT EXISTS system_secrets (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS api_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  last_used_at TEXT
);

CREATE TABLE IF NOT EXISTS oauth_clients (
  client_id TEXT PRIMARY KEY,
  client_secret_hash TEXT,
  client_name TEXT NOT NULL,
  redirect_uris_json TEXT NOT NULL,
  grant_types_json TEXT NOT NULL,
  response_types_json TEXT NOT NULL,
  token_endpoint_auth_method TEXT NOT NULL DEFAULT 'none',
  scope TEXT NOT NULL DEFAULT 'mcp:tools',
  client_uri TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS oauth_auth_codes (
  code_hash TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES oauth_clients(client_id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  redirect_uri TEXT NOT NULL,
  code_challenge TEXT NOT NULL,
  code_challenge_method TEXT NOT NULL DEFAULT 'S256',
  scope TEXT NOT NULL DEFAULT 'mcp:tools',
  resource TEXT,
  used INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS oauth_tokens (
  access_token_hash TEXT PRIMARY KEY,
  refresh_token_hash TEXT UNIQUE,
  family_id TEXT,
  client_id TEXT NOT NULL REFERENCES oauth_clients(client_id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope TEXT NOT NULL DEFAULT 'mcp:tools',
  resource TEXT,
  access_expires_at TEXT NOT NULL,
  refresh_expires_at TEXT,
  revoked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  last_used_at TEXT
);

CREATE TABLE IF NOT EXISTS mcp_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  active_session_id TEXT,
  client_info_json TEXT,
  protocol_version TEXT,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS peer_sessions (
  id TEXT PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS peer_session_members (
  session_id TEXT NOT NULL REFERENCES peer_sessions(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member',
  joined_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  PRIMARY KEY (session_id, user_id)
);

CREATE TABLE IF NOT EXISTS peer_checkpoints (
  id TEXT PRIMARY KEY,
  session_id TEXT REFERENCES peer_sessions(id) ON DELETE CASCADE,
  repo TEXT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  decisions_json TEXT NOT NULL DEFAULT '[]',
  open_questions_json TEXT NOT NULL DEFAULT '[]',
  files_json TEXT NOT NULL DEFAULT '[]',
  branch TEXT NOT NULL DEFAULT 'main',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS peer_checkpoints_fts USING fts5(
  checkpoint_id UNINDEXED,
  session_id UNINDEXED,
  repo UNINDEXED,
  user_id UNINDEXED,
  title,
  summary,
  decisions_text,
  open_questions_text,
  files_text
);

CREATE TABLE IF NOT EXISTS repo_access_cache (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  repo TEXT NOT NULL,
  allowed INTEGER NOT NULL,
  expires_at TEXT NOT NULL,
  PRIMARY KEY (user_id, repo)
);

CREATE TABLE IF NOT EXISTS peer_snapshots (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  repo TEXT NOT NULL,
  branch TEXT NOT NULL,
  touched_files_json TEXT NOT NULL DEFAULT '[]',
  latest_title TEXT NOT NULL,
  git_status_json TEXT NOT NULL DEFAULT '[]',
  recent_commits_json TEXT NOT NULL DEFAULT '[]',
  sessions_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, repo)
);

CREATE VIRTUAL TABLE IF NOT EXISTS peer_snapshots_fts USING fts5(
  user_id UNINDEXED,
  repo UNINDEXED,
  latest_title,
  touched_files_text,
  sessions_text
);

CREATE TABLE IF NOT EXISTS decision_memories (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  repo TEXT NOT NULL,
  session_id TEXT,
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  source_question_id TEXT,
  created_at TEXT NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS decision_memories_fts USING fts5(
  memory_id UNINDEXED,
  session_id UNINDEXED,
  repo UNINDEXED,
  user_id UNINDEXED,
  question,
  answer
);

CREATE TABLE IF NOT EXISTS inbox_questions (
  id TEXT PRIMARY KEY,
  repo TEXT NOT NULL,
  session_id TEXT,
  broadcast_session_id TEXT,
  from_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  answer TEXT,
  created_at TEXT NOT NULL,
  answered_at TEXT
);

CREATE TABLE IF NOT EXISTS inbox_question_replies (
  question_id TEXT NOT NULL REFERENCES inbox_questions(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  answer TEXT NOT NULL,
  answered_at TEXT NOT NULL,
  PRIMARY KEY (question_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_snapshots_repo ON peer_snapshots (repo, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_memories_user_repo ON decision_memories (user_id, repo, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_memories_session ON decision_memories (session_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_inbox_to_user ON inbox_questions (to_user_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_inbox_session ON inbox_questions (session_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_inbox_broadcast ON inbox_questions (broadcast_session_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_oauth_tokens_refresh ON oauth_tokens (refresh_token_hash);

CREATE INDEX IF NOT EXISTS idx_oauth_tokens_user ON oauth_tokens (user_id);

CREATE INDEX IF NOT EXISTS idx_mcp_sessions_user ON mcp_sessions (user_id, last_seen_at DESC);

CREATE INDEX IF NOT EXISTS idx_peer_sessions_code ON peer_sessions (code);

CREATE INDEX IF NOT EXISTS idx_peer_session_members_user ON peer_session_members (user_id, joined_at DESC);

CREATE INDEX IF NOT EXISTS idx_peer_checkpoints_session ON peer_checkpoints (session_id, user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_peer_checkpoints_repo ON peer_checkpoints (repo, user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_oauth_tokens_family_live ON oauth_tokens(family_id) WHERE revoked = 0;

-- SQLite executes this with the replacement UPDATE, including rollback.
CREATE TRIGGER IF NOT EXISTS oauth_refresh_predecessor AFTER UPDATE OF access_token_hash ON oauth_tokens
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
