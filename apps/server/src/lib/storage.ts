import { randomId } from "./crypto.js";

export interface UserRecord {
  id: string;
  githubId: number;
  githubLogin: string;
  displayName: string | null;
  avatarUrl: string | null;
  encryptedGithubToken: string;
  updatedAt: string;
}

export interface SnapshotSessionItem {
  sessionId: string;
  harness: string;
  timestamp: string;
  branch?: string;
  title: string;
  activeGoal: string;
  decisions: string[];
  approachesRejected: string[];
  touchedFiles: string[];
  excerpts: Array<{
    role: "user" | "assistant";
    text: string;
    timestamp?: string;
  }>;
}

export interface PeerSnapshotRecord {
  userId: string;
  githubLogin: string;
  displayName: string | null;
  avatarUrl: string | null;
  repo: string;
  branch: string;
  touchedFiles: string[];
  latestTitle: string;
  gitStatus: Array<{ status: string; path: string }>;
  recentCommits: Array<{ sha: string; subject: string }>;
  sessions: SnapshotSessionItem[];
  updatedAt: string;
}

export interface DecisionMemoryRecord {
  id: string;
  userId: string;
  repo: string;
  question: string;
  answer: string;
  sourceQuestionId: string | null;
  createdAt: string;
}

export interface InboxQuestionRecord {
  id: string;
  repo: string;
  fromUserId: string;
  fromGithubLogin: string;
  toUserId: string;
  toGithubLogin: string;
  question: string;
  status: "pending" | "answered";
  answer: string | null;
  createdAt: string;
  answeredAt: string | null;
}

/**
 * Runtime-portable StorageAdapter interface.
 * Can be backed by InMemoryStorageAdapter (tests/local), D1SqliteStorageAdapter (Cloudflare D1),
 * or a Cloud Firestore adapter (Google Cloud Run) with zero changes to routes or MCP logic.
 */
export interface StorageAdapter {
  upsertUser(input: {
    githubId: number;
    githubLogin: string;
    displayName: string | null;
    avatarUrl: string | null;
    encryptedGithubToken: string;
  }): Promise<UserRecord>;
  getUserByLogin(githubLogin: string): Promise<UserRecord | null>;
  createApiToken(tokenHash: string, userId: string): Promise<void>;
  getUserByTokenHash(tokenHash: string): Promise<UserRecord | null>;
  getRepoAccessCache(
    userId: string,
    repo: string,
  ): Promise<{ allowed: boolean; expiresAt: string } | null>;
  setRepoAccessCache(
    userId: string,
    repo: string,
    allowed: boolean,
    expiresAt: Date,
  ): Promise<void>;
  upsertPeerSnapshot(input: {
    userId: string;
    repo: string;
    branch: string;
    touchedFiles: string[];
    latestTitle: string;
    gitStatus: Array<{ status: string; path: string }>;
    recentCommits: Array<{ sha: string; subject: string }>;
    sessions: SnapshotSessionItem[];
  }): Promise<{ updatedAt: string }>;
  listPeerSnapshotsForRepo(repo: string): Promise<PeerSnapshotRecord[]>;
  getPeerSnapshot(userId: string, repo: string): Promise<PeerSnapshotRecord | null>;
  listDecisionMemories(userId: string, repo: string): Promise<DecisionMemoryRecord[]>;
  createInboxQuestion(input: {
    repo: string;
    fromUserId: string;
    toUserId: string;
    question: string;
  }): Promise<InboxQuestionRecord>;
  listInboxQuestionsForUser(userId: string): Promise<InboxQuestionRecord[]>;
  replyToInboxQuestion(input: {
    questionId: string;
    toUserId: string;
    answer: string;
  }): Promise<{
    question: InboxQuestionRecord;
    memory: DecisionMemoryRecord;
  }>;
}

export function normalizeRepoSlug(repo: string): string {
  return repo.trim().replace(/^\/+|\/+$/g, "").replace(/\.git$/i, "").toLowerCase();
}

export class InMemoryStorageAdapter implements StorageAdapter {
  private users = new Map<string, UserRecord>();
  private tokens = new Map<
    string,
    { userId: string; createdAt: string; lastUsedAt: string | null }
  >();
  private accessCache = new Map<
    string,
    { allowed: boolean; expiresAt: string }
  >();
  private snapshots = new Map<
    string,
    Omit<PeerSnapshotRecord, "githubLogin" | "displayName" | "avatarUrl">
  >();
  private memories: DecisionMemoryRecord[] = [];
  private inbox = new Map<
    string,
    {
      id: string;
      repo: string;
      fromUserId: string;
      toUserId: string;
      question: string;
      status: "pending" | "answered";
      answer: string | null;
      createdAt: string;
      answeredAt: string | null;
    }
  >();

  async upsertUser(input: {
    githubId: number;
    githubLogin: string;
    displayName: string | null;
    avatarUrl: string | null;
    encryptedGithubToken: string;
  }): Promise<UserRecord> {
    let existing: UserRecord | undefined;
    for (const u of this.users.values()) {
      if (
        u.githubId === input.githubId ||
        u.githubLogin.toLowerCase() === input.githubLogin.toLowerCase()
      ) {
        existing = u;
        break;
      }
    }
    const id = existing?.id ?? `usr_${input.githubId}`;
    const record: UserRecord = {
      id,
      githubId: input.githubId,
      githubLogin: input.githubLogin,
      displayName: input.displayName,
      avatarUrl: input.avatarUrl,
      encryptedGithubToken: input.encryptedGithubToken,
      updatedAt: new Date().toISOString(),
    };
    this.users.set(id, record);
    return record;
  }

  async getUserByLogin(githubLogin: string): Promise<UserRecord | null> {
    const clean = githubLogin.trim().replace(/^@+/, "").toLowerCase();
    for (const u of this.users.values()) {
      if (u.githubLogin.toLowerCase() === clean) return u;
    }
    return null;
  }

  async createApiToken(tokenHash: string, userId: string): Promise<void> {
    const now = new Date().toISOString();
    this.tokens.set(tokenHash, { userId, createdAt: now, lastUsedAt: now });
  }

  async getUserByTokenHash(tokenHash: string): Promise<UserRecord | null> {
    const tok = this.tokens.get(tokenHash);
    if (!tok) return null;
    tok.lastUsedAt = new Date().toISOString();
    return this.users.get(tok.userId) ?? null;
  }

  async getRepoAccessCache(
    userId: string,
    repo: string,
  ): Promise<{ allowed: boolean; expiresAt: string } | null> {
    const key = `${userId}:${normalizeRepoSlug(repo)}`;
    const entry = this.accessCache.get(key);
    if (!entry) return null;
    if (new Date(entry.expiresAt).getTime() <= Date.now()) {
      this.accessCache.delete(key);
      return null;
    }
    return entry;
  }

  async setRepoAccessCache(
    userId: string,
    repo: string,
    allowed: boolean,
    expiresAt: Date,
  ): Promise<void> {
    const key = `${userId}:${normalizeRepoSlug(repo)}`;
    this.accessCache.set(key, { allowed, expiresAt: expiresAt.toISOString() });
  }

  async upsertPeerSnapshot(input: {
    userId: string;
    repo: string;
    branch: string;
    touchedFiles: string[];
    latestTitle: string;
    gitStatus: Array<{ status: string; path: string }>;
    recentCommits: Array<{ sha: string; subject: string }>;
    sessions: SnapshotSessionItem[];
  }): Promise<{ updatedAt: string }> {
    const normalizedRepo = normalizeRepoSlug(input.repo);
    const updatedAt = new Date().toISOString();
    this.snapshots.set(`${input.userId}:${normalizedRepo}`, {
      userId: input.userId,
      repo: normalizedRepo,
      branch: input.branch,
      touchedFiles: input.touchedFiles,
      latestTitle: input.latestTitle,
      gitStatus: input.gitStatus,
      recentCommits: input.recentCommits,
      sessions: input.sessions,
      updatedAt,
    });
    return { updatedAt };
  }

  async listPeerSnapshotsForRepo(repo: string): Promise<PeerSnapshotRecord[]> {
    const normalizedRepo = normalizeRepoSlug(repo);
    const out: PeerSnapshotRecord[] = [];
    for (const snap of this.snapshots.values()) {
      if (snap.repo === normalizedRepo) {
        const user = this.users.get(snap.userId);
        if (!user) continue;
        out.push({
          ...snap,
          githubLogin: user.githubLogin,
          displayName: user.displayName,
          avatarUrl: user.avatarUrl,
        });
      }
    }
    out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return out;
  }

  async getPeerSnapshot(
    userId: string,
    repo: string,
  ): Promise<PeerSnapshotRecord | null> {
    const normalizedRepo = normalizeRepoSlug(repo);
    const snap = this.snapshots.get(`${userId}:${normalizedRepo}`);
    if (!snap) return null;
    const user = this.users.get(userId);
    if (!user) return null;
    return {
      ...snap,
      githubLogin: user.githubLogin,
      displayName: user.displayName,
      avatarUrl: user.avatarUrl,
    };
  }

  async listDecisionMemories(
    userId: string,
    repo: string,
  ): Promise<DecisionMemoryRecord[]> {
    const normalizedRepo = normalizeRepoSlug(repo);
    return this.memories
      .filter((m) => m.userId === userId && m.repo === normalizedRepo)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async createInboxQuestion(input: {
    repo: string;
    fromUserId: string;
    toUserId: string;
    question: string;
  }): Promise<InboxQuestionRecord> {
    const id = randomId("q");
    const createdAt = new Date().toISOString();
    const normalizedRepo = normalizeRepoSlug(input.repo);
    const raw = {
      id,
      repo: normalizedRepo,
      fromUserId: input.fromUserId,
      toUserId: input.toUserId,
      question: input.question,
      status: "pending" as const,
      answer: null,
      createdAt,
      answeredAt: null,
    };
    this.inbox.set(id, raw);
    const fromUser = this.users.get(input.fromUserId);
    const toUser = this.users.get(input.toUserId);
    return {
      ...raw,
      fromGithubLogin: fromUser?.githubLogin ?? "unknown",
      toGithubLogin: toUser?.githubLogin ?? "unknown",
    };
  }

  async listInboxQuestionsForUser(
    userId: string,
  ): Promise<InboxQuestionRecord[]> {
    const list: InboxQuestionRecord[] = [];
    for (const q of this.inbox.values()) {
      if (q.toUserId === userId) {
        const fromUser = this.users.get(q.fromUserId);
        const toUser = this.users.get(q.toUserId);
        list.push({
          ...q,
          fromGithubLogin: fromUser?.githubLogin ?? "unknown",
          toGithubLogin: toUser?.githubLogin ?? "unknown",
        });
      }
    }
    list.sort((a, b) => {
      if (a.status !== b.status) {
        return a.status === "pending" ? -1 : 1;
      }
      return b.createdAt.localeCompare(a.createdAt);
    });
    return list;
  }

  async replyToInboxQuestion(input: {
    questionId: string;
    toUserId: string;
    answer: string;
  }): Promise<{
    question: InboxQuestionRecord;
    memory: DecisionMemoryRecord;
  }> {
    const q = this.inbox.get(input.questionId);
    if (!q || q.toUserId !== input.toUserId) {
      throw new Error(`Inbox question "${input.questionId}" not found.`);
    }
    const now = new Date().toISOString();
    q.status = "answered";
    q.answer = input.answer;
    q.answeredAt = now;

    const memory: DecisionMemoryRecord = {
      id: randomId("mem"),
      userId: input.toUserId,
      repo: q.repo,
      question: q.question,
      answer: input.answer,
      sourceQuestionId: q.id,
      createdAt: now,
    };
    this.memories.push(memory);

    const fromUser = this.users.get(q.fromUserId);
    const toUser = this.users.get(q.toUserId);
    return {
      question: {
        ...q,
        fromGithubLogin: fromUser?.githubLogin ?? "unknown",
        toGithubLogin: toUser?.githubLogin ?? "unknown",
      },
      memory,
    };
  }
}

/**
 * Minimal Cloudflare D1 interface so D1SqliteStorageAdapter works directly with `env.DB`
 * on Cloudflare Workers without requiring `@cloudflare/workers-types` at runtime.
 */
export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
}

function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== "string" || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export class D1SqliteStorageAdapter implements StorageAdapter {
  constructor(private readonly db: D1DatabaseLike) {}

  private mapUser(row: Record<string, unknown>): UserRecord {
    return {
      id: String(row.id),
      githubId: Number(row.github_id),
      githubLogin: String(row.github_login),
      displayName: row.display_name ? String(row.display_name) : null,
      avatarUrl: row.avatar_url ? String(row.avatar_url) : null,
      encryptedGithubToken: String(row.encrypted_github_token),
      updatedAt: String(row.updated_at),
    };
  }

  async upsertUser(input: {
    githubId: number;
    githubLogin: string;
    displayName: string | null;
    avatarUrl: string | null;
    encryptedGithubToken: string;
  }): Promise<UserRecord> {
    const id = `usr_${input.githubId}`;
    const now = new Date().toISOString();
    await this.db
      .prepare(
        `INSERT INTO users (id, github_id, github_login, display_name, avatar_url, encrypted_github_token, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (github_id) DO UPDATE SET
           github_login = excluded.github_login,
           display_name = excluded.display_name,
           avatar_url = excluded.avatar_url,
           encrypted_github_token = excluded.encrypted_github_token,
           updated_at = excluded.updated_at`,
      )
      .bind(
        id,
        input.githubId,
        input.githubLogin,
        input.displayName,
        input.avatarUrl,
        input.encryptedGithubToken,
        now,
      )
      .run();

    const row = await this.db
      .prepare(`SELECT * FROM users WHERE github_id = ? LIMIT 1`)
      .bind(input.githubId)
      .first<Record<string, unknown>>();
    return this.mapUser(row!);
  }

  async getUserByLogin(githubLogin: string): Promise<UserRecord | null> {
    const clean = githubLogin.trim().replace(/^@+/, "");
    const row = await this.db
      .prepare(`SELECT * FROM users WHERE LOWER(github_login) = LOWER(?) LIMIT 1`)
      .bind(clean)
      .first<Record<string, unknown>>();
    return row ? this.mapUser(row) : null;
  }

  async createApiToken(tokenHash: string, userId: string): Promise<void> {
    const now = new Date().toISOString();
    await this.db
      .prepare(
        `INSERT INTO api_tokens (token_hash, user_id, created_at, last_used_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT (token_hash) DO UPDATE SET last_used_at = excluded.last_used_at`,
      )
      .bind(tokenHash, userId, now, now)
      .run();
  }

  async getUserByTokenHash(tokenHash: string): Promise<UserRecord | null> {
    const now = new Date().toISOString();
    const tok = await this.db
      .prepare(`SELECT user_id FROM api_tokens WHERE token_hash = ? LIMIT 1`)
      .bind(tokenHash)
      .first<{ user_id: string }>();
    if (!tok) return null;
    await this.db
      .prepare(`UPDATE api_tokens SET last_used_at = ? WHERE token_hash = ?`)
      .bind(now, tokenHash)
      .run();
    const row = await this.db
      .prepare(`SELECT * FROM users WHERE id = ? LIMIT 1`)
      .bind(tok.user_id)
      .first<Record<string, unknown>>();
    return row ? this.mapUser(row) : null;
  }

  async getRepoAccessCache(
    userId: string,
    repo: string,
  ): Promise<{ allowed: boolean; expiresAt: string } | null> {
    const normalizedRepo = normalizeRepoSlug(repo);
    const now = new Date().toISOString();
    const row = await this.db
      .prepare(
        `SELECT allowed, expires_at FROM repo_access_cache
         WHERE user_id = ? AND repo = ? AND expires_at > ? LIMIT 1`,
      )
      .bind(userId, normalizedRepo, now)
      .first<{ allowed: number; expires_at: string }>();
    if (!row) return null;
    return { allowed: Boolean(row.allowed), expiresAt: row.expires_at };
  }

  async setRepoAccessCache(
    userId: string,
    repo: string,
    allowed: boolean,
    expiresAt: Date,
  ): Promise<void> {
    const normalizedRepo = normalizeRepoSlug(repo);
    await this.db
      .prepare(
        `INSERT INTO repo_access_cache (user_id, repo, allowed, expires_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT (user_id, repo) DO UPDATE SET
           allowed = excluded.allowed,
           expires_at = excluded.expires_at`,
      )
      .bind(userId, normalizedRepo, allowed ? 1 : 0, expiresAt.toISOString())
      .run();
  }

  async upsertPeerSnapshot(input: {
    userId: string;
    repo: string;
    branch: string;
    touchedFiles: string[];
    latestTitle: string;
    gitStatus: Array<{ status: string; path: string }>;
    recentCommits: Array<{ sha: string; subject: string }>;
    sessions: SnapshotSessionItem[];
  }): Promise<{ updatedAt: string }> {
    const normalizedRepo = normalizeRepoSlug(input.repo);
    const updatedAt = new Date().toISOString();
    await this.db
      .prepare(
        `INSERT INTO peer_snapshots (
           user_id, repo, branch, touched_files_json, latest_title,
           git_status_json, recent_commits_json, sessions_json, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (user_id, repo) DO UPDATE SET
           branch = excluded.branch,
           touched_files_json = excluded.touched_files_json,
           latest_title = excluded.latest_title,
           git_status_json = excluded.git_status_json,
           recent_commits_json = excluded.recent_commits_json,
           sessions_json = excluded.sessions_json,
           updated_at = excluded.updated_at`,
      )
      .bind(
        input.userId,
        normalizedRepo,
        input.branch,
        JSON.stringify(input.touchedFiles),
        input.latestTitle,
        JSON.stringify(input.gitStatus),
        JSON.stringify(input.recentCommits),
        JSON.stringify(input.sessions),
        updatedAt,
      )
      .run();

    const touchedText = input.touchedFiles.join(" ");
    const sessionsText = input.sessions
      .map((s) => `${s.title} ${s.activeGoal} ${s.decisions.join(" ")}`)
      .join(" ");
    await this.db
      .prepare(`DELETE FROM peer_snapshots_fts WHERE user_id = ? AND repo = ?`)
      .bind(input.userId, normalizedRepo)
      .run();
    await this.db
      .prepare(
        `INSERT INTO peer_snapshots_fts (user_id, repo, latest_title, touched_files_text, sessions_text)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .bind(
        input.userId,
        normalizedRepo,
        input.latestTitle,
        touchedText,
        sessionsText,
      )
      .run();

    return { updatedAt };
  }

  private mapSnapshot(row: Record<string, unknown>): PeerSnapshotRecord {
    return {
      userId: String(row.user_id),
      githubLogin: String(row.github_login),
      displayName: row.display_name ? String(row.display_name) : null,
      avatarUrl: row.avatar_url ? String(row.avatar_url) : null,
      repo: String(row.repo),
      branch: String(row.branch),
      touchedFiles: parseJsonSafe(row.touched_files_json, []),
      latestTitle: String(row.latest_title),
      gitStatus: parseJsonSafe(row.git_status_json, []),
      recentCommits: parseJsonSafe(row.recent_commits_json, []),
      sessions: parseJsonSafe(row.sessions_json, []),
      updatedAt: String(row.updated_at),
    };
  }

  async listPeerSnapshotsForRepo(repo: string): Promise<PeerSnapshotRecord[]> {
    const normalizedRepo = normalizeRepoSlug(repo);
    const { results } = await this.db
      .prepare(
        `SELECT s.*, u.github_login, u.display_name, u.avatar_url
         FROM peer_snapshots s
         JOIN users u ON u.id = s.user_id
         WHERE s.repo = ?
         ORDER BY s.updated_at DESC`,
      )
      .bind(normalizedRepo)
      .all<Record<string, unknown>>();
    return results.map((r) => this.mapSnapshot(r));
  }

  async getPeerSnapshot(
    userId: string,
    repo: string,
  ): Promise<PeerSnapshotRecord | null> {
    const normalizedRepo = normalizeRepoSlug(repo);
    const row = await this.db
      .prepare(
        `SELECT s.*, u.github_login, u.display_name, u.avatar_url
         FROM peer_snapshots s
         JOIN users u ON u.id = s.user_id
         WHERE s.user_id = ? AND s.repo = ?
         LIMIT 1`,
      )
      .bind(userId, normalizedRepo)
      .first<Record<string, unknown>>();
    return row ? this.mapSnapshot(row) : null;
  }

  async listDecisionMemories(
    userId: string,
    repo: string,
  ): Promise<DecisionMemoryRecord[]> {
    const normalizedRepo = normalizeRepoSlug(repo);
    const { results } = await this.db
      .prepare(
        `SELECT * FROM decision_memories
         WHERE user_id = ? AND repo = ?
         ORDER BY created_at DESC LIMIT 50`,
      )
      .bind(userId, normalizedRepo)
      .all<Record<string, unknown>>();
    return results.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      repo: String(r.repo),
      question: String(r.question),
      answer: String(r.answer),
      sourceQuestionId: r.source_question_id ? String(r.source_question_id) : null,
      createdAt: String(r.created_at),
    }));
  }

  async createInboxQuestion(input: {
    repo: string;
    fromUserId: string;
    toUserId: string;
    question: string;
  }): Promise<InboxQuestionRecord> {
    const id = randomId("q");
    const createdAt = new Date().toISOString();
    const normalizedRepo = normalizeRepoSlug(input.repo);
    await this.db
      .prepare(
        `INSERT INTO inbox_questions (id, repo, from_user_id, to_user_id, question, status, created_at)
         VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
      )
      .bind(id, normalizedRepo, input.fromUserId, input.toUserId, input.question, createdAt)
      .run();

    const row = await this.db
      .prepare(
        `SELECT q.*, uf.github_login AS from_login, ut.github_login AS to_login
         FROM inbox_questions q
         JOIN users uf ON uf.id = q.from_user_id
         JOIN users ut ON ut.id = q.to_user_id
         WHERE q.id = ? LIMIT 1`,
      )
      .bind(id)
      .first<Record<string, unknown>>();
    const r = row!;
    return {
      id: String(r.id),
      repo: String(r.repo),
      fromUserId: String(r.from_user_id),
      fromGithubLogin: String(r.from_login),
      toUserId: String(r.to_user_id),
      toGithubLogin: String(r.to_login),
      question: String(r.question),
      status: "pending",
      answer: null,
      createdAt: String(r.created_at),
      answeredAt: null,
    };
  }

  async listInboxQuestionsForUser(
    userId: string,
  ): Promise<InboxQuestionRecord[]> {
    const { results } = await this.db
      .prepare(
        `SELECT q.*, uf.github_login AS from_login, ut.github_login AS to_login
         FROM inbox_questions q
         JOIN users uf ON uf.id = q.from_user_id
         JOIN users ut ON ut.id = q.to_user_id
         WHERE q.to_user_id = ?
         ORDER BY CASE WHEN q.status = 'pending' THEN 0 ELSE 1 END ASC, q.created_at DESC
         LIMIT 50`,
      )
      .bind(userId)
      .all<Record<string, unknown>>();
    return results.map((r) => ({
      id: String(r.id),
      repo: String(r.repo),
      fromUserId: String(r.from_user_id),
      fromGithubLogin: String(r.from_login),
      toUserId: String(r.to_user_id),
      toGithubLogin: String(r.to_login),
      question: String(r.question),
      status: r.status === "answered" ? "answered" : "pending",
      answer: r.answer ? String(r.answer) : null,
      createdAt: String(r.created_at),
      answeredAt: r.answered_at ? String(r.answered_at) : null,
    }));
  }

  async replyToInboxQuestion(input: {
    questionId: string;
    toUserId: string;
    answer: string;
  }): Promise<{
    question: InboxQuestionRecord;
    memory: DecisionMemoryRecord;
  }> {
    const existing = await this.db
      .prepare(`SELECT * FROM inbox_questions WHERE id = ? AND to_user_id = ? LIMIT 1`)
      .bind(input.questionId, input.toUserId)
      .first<Record<string, unknown>>();
    if (!existing) {
      throw new Error(`Inbox question "${input.questionId}" not found.`);
    }

    const now = new Date().toISOString();
    await this.db
      .prepare(
        `UPDATE inbox_questions SET status = 'answered', answer = ?, answered_at = ?
         WHERE id = ? AND to_user_id = ?`,
      )
      .bind(input.answer, now, input.questionId, input.toUserId)
      .run();

    const memId = randomId("mem");
    const repo = String(existing.repo);
    const questionText = String(existing.question);
    await this.db
      .prepare(
        `INSERT INTO decision_memories (id, user_id, repo, question, answer, source_question_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(memId, input.toUserId, repo, questionText, input.answer, input.questionId, now)
      .run();

    const fullRow = await this.db
      .prepare(
        `SELECT q.*, uf.github_login AS from_login, ut.github_login AS to_login
         FROM inbox_questions q
         JOIN users uf ON uf.id = q.from_user_id
         JOIN users ut ON ut.id = q.to_user_id
         WHERE q.id = ? LIMIT 1`,
      )
      .bind(input.questionId)
      .first<Record<string, unknown>>();
    const r = fullRow!;

    return {
      question: {
        id: String(r.id),
        repo: String(r.repo),
        fromUserId: String(r.from_user_id),
        fromGithubLogin: String(r.from_login),
        toUserId: String(r.to_user_id),
        toGithubLogin: String(r.to_login),
        question: String(r.question),
        status: "answered",
        answer: String(r.answer),
        createdAt: String(r.created_at),
        answeredAt: String(r.answered_at),
      },
      memory: {
        id: memId,
        userId: input.toUserId,
        repo,
        question: questionText,
        answer: input.answer,
        sourceQuestionId: input.questionId,
        createdAt: now,
      },
    };
  }
}
