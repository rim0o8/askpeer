CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  github_id INTEGER UNIQUE NOT NULL,
  github_login TEXT UNIQUE NOT NULL COLLATE NOCASE,
  display_name TEXT,
  avatar_url TEXT,
  encrypted_github_token TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS api_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  last_used_at TEXT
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
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  source_question_id TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS inbox_questions (
  id TEXT PRIMARY KEY,
  repo TEXT NOT NULL,
  from_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  answer TEXT,
  created_at TEXT NOT NULL,
  answered_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_snapshots_repo ON peer_snapshots (repo, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_memories_user_repo ON decision_memories (user_id, repo, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_inbox_to_user ON inbox_questions (to_user_id, status, created_at DESC);
