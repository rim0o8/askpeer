import { predecessorTrigger, refreshSchemaQuery } from "./refresh-schema.js";
import {
  generateRandomHexSecret,
  mintPairingCode,
  normalizePairingCode,
  randomId,
  randomNegativeUserIdNumber,
} from "./crypto.js";

export interface UserRecord {
  id: string;
  githubId: number;
  githubLogin: string;
  displayName: string | null;
  avatarUrl: string | null;
  encryptedGithubToken: string;
  updatedAt: string;
  recoveryKeyHash?: string | null;
  activeSessionId?: string | null;
  lastSeenAt?: string | null;
  authMethod?: "github" | "handle";
}

export interface OAuthClientRecord {
  clientId: string;
  clientSecretHash: string | null;
  clientName: string;
  redirectUris: string[];
  grantTypes: string[];
  responseTypes: string[];
  tokenEndpointAuthMethod: string;
  scope: string;
  clientUri: string | null;
  createdAt: number;
}

export interface OAuthAuthCodeRecord {
  codeHash: string;
  clientId: string;
  userId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  scope: string;
  resource: string | null;
  used: boolean;
  expiresAt: string;
  createdAt: string;
}

export interface OAuthTokenRecord {
  accessTokenHash: string;
  refreshTokenHash: string | null;
  clientId: string;
  userId: string;
  scope: string;
  resource: string | null;
  accessExpiresAt: string;
  refreshExpiresAt: string | null;
  revoked: boolean;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface McpSessionRecord {
  id: string;
  userId: string;
  activeSessionId: string | null;
  clientInfo: Record<string, unknown> | null;
  protocolVersion: string | null;
  createdAt: string;
  lastSeenAt: string;
}

export interface PeerSessionRecord {
  id: string;
  code: string;
  name: string;
  createdByUserId: string;
  status: "active" | "closed";
  createdAt: string;
  updatedAt: string;
}

export interface PeerSessionMemberRecord {
  sessionId: string;
  userId: string;
  handle: string;
  displayName: string | null;
  avatarUrl: string | null;
  role: "owner" | "member";
  joinedAt: string;
  lastSeenAt: string;
}

export interface UserPeerSessionSummary extends PeerSessionRecord {
  role: "owner" | "member";
  joinedAt: string;
  memberCount: number;
  isActive: boolean;
}

export interface PeerCheckpointRecord {
  id: string;
  sessionId: string | null;
  repo: string | null;
  userId: string;
  handle: string;
  displayName: string | null;
  title: string;
  summary: string;
  decisions: string[];
  openQuestions: string[];
  files: string[];
  branch: string;
  createdAt: string;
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
  lastSeenAt?: string | null;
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
  handle?: string;
  repo: string;
  sessionId?: string | null;
  question: string;
  answer: string;
  sourceQuestionId: string | null;
  createdAt: string;
}

export interface InboxQuestionRecord {
  id: string;
  repo: string;
  sessionId?: string | null;
  broadcastSessionId?: string | null;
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

export interface StorageAdapter {
  getOrCreateSystemSecret(key: string): Promise<string>;
  upsertUser(input: {
    githubId: number;
    githubLogin: string;
    displayName: string | null;
    avatarUrl: string | null;
    encryptedGithubToken: string;
  }): Promise<UserRecord>;
  createQuickHandleUser(input: {
    handle: string;
    displayName: string | null;
    recoveryKeyHash: string;
  }): Promise<UserRecord>;
  getUserById(userId: string): Promise<UserRecord | null>;
  getUserByLogin(githubLogin: string): Promise<UserRecord | null>;
  getUserByGithubId(githubId: number): Promise<UserRecord | null>;
  updateUserRecoveryKeyHash(
    userId: string,
    recoveryKeyHash: string,
  ): Promise<void>;
  linkGithubToUser(input: {
    userId: string;
    githubId: number;
    githubLogin: string;
    displayName: string | null;
    avatarUrl: string | null;
    encryptedGithubToken: string;
  }): Promise<UserRecord>;
  touchUserLastSeen(userId: string): Promise<void>;
  setUserActiveSession(userId: string, sessionId: string | null): Promise<void>;

  createApiToken(tokenHash: string, userId: string): Promise<void>;
  getUserByTokenHash(tokenHash: string): Promise<UserRecord | null>;

  createOAuthClient(input: {
    clientId: string;
    clientSecretHash: string | null;
    clientName: string;
    redirectUris: string[];
    grantTypes: string[];
    responseTypes: string[];
    tokenEndpointAuthMethod: string;
    scope: string;
    clientUri: string | null;
    createdAt: number;
  }): Promise<OAuthClientRecord>;
  getOAuthClient(clientId: string): Promise<OAuthClientRecord | null>;

  createOAuthAuthCode(input: {
    codeHash: string;
    clientId: string;
    userId: string;
    redirectUri: string;
    codeChallenge: string;
    codeChallengeMethod: string;
    scope: string;
    resource: string | null;
    expiresAt: string;
  }): Promise<void>;
  consumeOAuthAuthCode(codeHash: string): Promise<OAuthAuthCodeRecord | null>;

  createOAuthTokenPair(input: {
    accessTokenHash: string;
    refreshTokenHash: string;
    clientId: string;
    userId: string;
    scope: string;
    resource: string | null;
    accessExpiresAt: string;
    refreshExpiresAt: string;
  }): Promise<void>;
  getUserByAccessTokenHash(accessTokenHash: string): Promise<UserRecord | null>;
  rotateOAuthRefreshToken(input: {
    clientId?: string;
    oldRefreshTokenHash: string;
    newAccessTokenHash: string;
    newRefreshTokenHash: string;
    accessExpiresAt: string;
    refreshExpiresAt: string;
  }): Promise<OAuthTokenRecord | null>;

  createMcpSession(input: {
    id: string;
    userId: string;
    activeSessionId: string | null;
    clientInfo: Record<string, unknown> | null;
    protocolVersion: string | null;
  }): Promise<McpSessionRecord>;
  getMcpSession(
    sessionId: string,
    userId: string,
  ): Promise<McpSessionRecord | null>;
  touchMcpSession(sessionId: string, userId: string): Promise<void>;
  setMcpSessionActiveRoom(
    sessionId: string,
    userId: string,
    activeSessionId: string | null,
  ): Promise<void>;
  deleteMcpSession(sessionId: string, userId: string): Promise<boolean>;

  createPeerSession(input: {
    creatorUserId: string;
    name: string;
  }): Promise<PeerSessionRecord>;
  getPeerSessionById(sessionId: string): Promise<PeerSessionRecord | null>;
  getPeerSessionByCode(code: string): Promise<PeerSessionRecord | null>;
  joinPeerSession(
    sessionId: string,
    userId: string,
  ): Promise<PeerSessionRecord>;
  leavePeerSession(
    sessionId: string,
    userId: string,
  ): Promise<{ remainingMembers: number; nextActiveSessionId: string | null }>;
  listPeerSessionMembers(sessionId: string): Promise<PeerSessionMemberRecord[]>;
  listUserPeerSessions(userId: string): Promise<UserPeerSessionSummary[]>;

  createPeerCheckpoint(input: {
    id?: string;
    sessionId?: string | null;
    repo?: string | null;
    userId: string;
    title: string;
    summary: string;
    decisions: string[];
    openQuestions: string[];
    files: string[];
    branch: string;
  }): Promise<PeerCheckpointRecord>;
  latestRoomCheckpoint(sessionId: string, userId: string): Promise<PeerCheckpointRecord | null>;
  listPeerCheckpointsForSession(
    sessionId: string,
  ): Promise<PeerCheckpointRecord[]>;
  listPeerCheckpointsForRepo(repo: string): Promise<PeerCheckpointRecord[]>;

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
  getPeerSnapshot(
    userId: string,
    repo: string,
  ): Promise<PeerSnapshotRecord | null>;
  listDecisionMemories(
    userId: string,
    repo: string,
  ): Promise<DecisionMemoryRecord[]>;
  listSessionDecisionMemories(
    sessionId: string,
    targetUserId?: string,
  ): Promise<DecisionMemoryRecord[]>;
  createInboxQuestion(input: {
    repo: string;
    fromUserId: string;
    toUserId: string;
    question: string;
  }): Promise<InboxQuestionRecord>;
  createScopedInboxQuestion(input: {
    repo: string;
    sessionId?: string | null;
    broadcastSessionId?: string | null;
    fromUserId: string;
    toUserId: string;
    question: string;
  }): Promise<InboxQuestionRecord>;
  listInboxQuestionsForUser(userId: string): Promise<InboxQuestionRecord[]>;
  listScopedInboxQuestionsForUser(input: {
    userId: string;
    sessionId?: string | null;
    repo?: string | null;
  }): Promise<InboxQuestionRecord[]>;
  countPendingInboxForUser(input: {
    userId: string;
    activeSessionId?: string | null;
  }): Promise<number>;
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

type CheckpointPayload = Pick<PeerCheckpointRecord, "title" | "summary" | "decisions" | "openQuestions" | "files" | "branch">;

export function canonicalCheckpointPayload(cp: CheckpointPayload): string {
  return JSON.stringify([cp.title, cp.summary, cp.decisions, cp.openQuestions, cp.files, cp.branch]);
}

function verifyCheckpointReplay(saved: PeerCheckpointRecord, requested: CheckpointPayload): PeerCheckpointRecord {
  if (canonicalCheckpointPayload(saved) !== canonicalCheckpointPayload(requested)) {
    throw new Error("Idempotency key already used with a different checkpoint payload.");
  }
  return saved;
}

export class InMemoryStorageAdapter implements StorageAdapter {
  private secrets = new Map<string, string>();
  private users = new Map<string, UserRecord>();
  private tokens = new Map<
    string,
    { userId: string; createdAt: string; lastUsedAt: string | null }
  >();
  private oauthClients = new Map<string, OAuthClientRecord>();
  private oauthCodes = new Map<string, OAuthAuthCodeRecord>();
  private oauthTokens = new Map<string, OAuthTokenRecord & { familyId: string }>();
  private mcpSessions = new Map<string, McpSessionRecord>();
  private peerSessions = new Map<string, PeerSessionRecord>();
  private peerMembers = new Map<
    string,
    Array<{
      userId: string;
      role: "owner" | "member";
      joinedAt: string;
      lastSeenAt: string;
    }>
  >();
  private checkpoints: PeerCheckpointRecord[] = [];
  private accessCache = new Map<
    string,
    { allowed: boolean; expiresAt: string }
  >();
  private snapshots = new Map<
    string,
    Omit<PeerSnapshotRecord, "githubLogin" | "displayName" | "avatarUrl" | "lastSeenAt">
  >();
  private memories: DecisionMemoryRecord[] = [];
  private inbox = new Map<
    string,
    {
      id: string;
      repo: string;
      sessionId: string | null;
      broadcastSessionId: string | null;
      fromUserId: string;
      toUserId: string;
      question: string;
      status: "pending" | "answered";
      answer: string | null;
      createdAt: string;
      answeredAt: string | null;
    }
  >();
  private inboxReplies = new Map<string, string>(); // `${questionId}:${userId}` -> answer

  async getOrCreateSystemSecret(key: string): Promise<string> {
    let existing = this.secrets.get(key);
    if (!existing) {
      existing = generateRandomHexSecret(32);
      this.secrets.set(key, existing);
    }
    return existing;
  }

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
    const now = new Date().toISOString();
    const id = existing?.id ?? `usr_${input.githubId}`;
    const record: UserRecord = {
      id,
      githubId: input.githubId,
      githubLogin: input.githubLogin,
      displayName: input.displayName,
      avatarUrl: input.avatarUrl,
      encryptedGithubToken: input.encryptedGithubToken,
      updatedAt: now,
      recoveryKeyHash: existing?.recoveryKeyHash ?? null,
      activeSessionId: existing?.activeSessionId ?? null,
      lastSeenAt: now,
      authMethod: "github",
    };
    this.users.set(id, record);
    return record;
  }

  async createQuickHandleUser(input: {
    handle: string;
    displayName: string | null;
    recoveryKeyHash: string;
  }): Promise<UserRecord> {
    const clean = input.handle.trim().toLowerCase();
    for (const u of this.users.values()) {
      if (u.githubLogin.toLowerCase() === clean) {
        throw new Error(`Handle @${clean} is already claimed.`);
      }
    }
    let negId = randomNegativeUserIdNumber();
    while ([...this.users.values()].some((u) => u.githubId === negId)) {
      negId = randomNegativeUserIdNumber();
    }
    const now = new Date().toISOString();
    const id = randomId("usr");
    const record: UserRecord = {
      id,
      githubId: negId,
      githubLogin: clean,
      displayName: input.displayName,
      avatarUrl: null,
      encryptedGithubToken: "",
      updatedAt: now,
      recoveryKeyHash: input.recoveryKeyHash,
      activeSessionId: null,
      lastSeenAt: now,
      authMethod: "handle",
    };
    this.users.set(id, record);
    return record;
  }

  async getUserById(userId: string): Promise<UserRecord | null> {
    return this.users.get(userId) ?? null;
  }

  async getUserByLogin(githubLogin: string): Promise<UserRecord | null> {
    const clean = githubLogin.trim().replace(/^@+/, "").toLowerCase();
    for (const u of this.users.values()) {
      if (u.githubLogin.toLowerCase() === clean) return u;
    }
    return null;
  }

  async getUserByGithubId(githubId: number): Promise<UserRecord | null> {
    for (const u of this.users.values()) {
      if (u.githubId === githubId) return u;
    }
    return null;
  }

  async updateUserRecoveryKeyHash(
    userId: string,
    recoveryKeyHash: string,
  ): Promise<void> {
    const u = this.users.get(userId);
    if (u) {
      u.recoveryKeyHash = recoveryKeyHash;
      u.updatedAt = new Date().toISOString();
    }
  }

  async linkGithubToUser(input: {
    userId: string;
    githubId: number;
    githubLogin: string;
    displayName: string | null;
    avatarUrl: string | null;
    encryptedGithubToken: string;
  }): Promise<UserRecord> {
    const u = this.users.get(input.userId);
    if (!u) {
      throw new Error("User not found.");
    }
    const now = new Date().toISOString();
    u.githubId = input.githubId;
    u.githubLogin = input.githubLogin;
    u.displayName = input.displayName ?? u.displayName;
    u.avatarUrl = input.avatarUrl ?? u.avatarUrl;
    u.encryptedGithubToken = input.encryptedGithubToken;
    u.authMethod = "github";
    u.lastSeenAt = now;
    u.updatedAt = now;
    return u;
  }

  async touchUserLastSeen(userId: string): Promise<void> {
    const u = this.users.get(userId);
    if (u) {
      u.lastSeenAt = new Date().toISOString();
    }
  }

  async setUserActiveSession(
    userId: string,
    sessionId: string | null,
  ): Promise<void> {
    const u = this.users.get(userId);
    if (u) {
      u.activeSessionId = sessionId;
      u.updatedAt = new Date().toISOString();
    }
  }

  async createApiToken(tokenHash: string, userId: string): Promise<void> {
    const now = new Date().toISOString();
    this.tokens.set(tokenHash, { userId, createdAt: now, lastUsedAt: now });
  }

  async getUserByTokenHash(tokenHash: string): Promise<UserRecord | null> {
    const tok = this.tokens.get(tokenHash);
    if (!tok) return null;
    const now = new Date().toISOString();
    tok.lastUsedAt = now;
    const u = this.users.get(tok.userId) ?? null;
    if (u) u.lastSeenAt = now;
    return u;
  }

  async createOAuthClient(
    input: OAuthClientRecord,
  ): Promise<OAuthClientRecord> {
    this.oauthClients.set(input.clientId, input);
    return input;
  }

  async getOAuthClient(clientId: string): Promise<OAuthClientRecord | null> {
    return this.oauthClients.get(clientId) ?? null;
  }

  async createOAuthAuthCode(input: {
    codeHash: string;
    clientId: string;
    userId: string;
    redirectUri: string;
    codeChallenge: string;
    codeChallengeMethod: string;
    scope: string;
    resource: string | null;
    expiresAt: string;
  }): Promise<void> {
    this.oauthCodes.set(input.codeHash, {
      ...input,
      used: false,
      createdAt: new Date().toISOString(),
    });
  }

  async consumeOAuthAuthCode(
    codeHash: string,
  ): Promise<OAuthAuthCodeRecord | null> {
    const entry = this.oauthCodes.get(codeHash);
    if (!entry) return null;
    if (entry.used) return null;
    if (new Date(entry.expiresAt).getTime() <= Date.now()) {
      entry.used = true;
      return null;
    }
    entry.used = true;
    return { ...entry };
  }

  async createOAuthTokenPair(input: {
    accessTokenHash: string;
    refreshTokenHash: string;
    clientId: string;
    userId: string;
    scope: string;
    resource: string | null;
    accessExpiresAt: string;
    refreshExpiresAt: string;
  }): Promise<void> {
    const now = new Date().toISOString();
    this.oauthTokens.set(input.accessTokenHash, {
      ...input,
      familyId: input.accessTokenHash,
      revoked: false,
      createdAt: now,
      lastUsedAt: now,
    });
  }

  async getUserByAccessTokenHash(
    accessTokenHash: string,
  ): Promise<UserRecord | null> {
    const tok = this.oauthTokens.get(accessTokenHash);
    if (!tok || tok.revoked) return null;
    if (new Date(tok.accessExpiresAt).getTime() <= Date.now()) return null;
    const now = new Date().toISOString();
    tok.lastUsedAt = now;
    const u = this.users.get(tok.userId) ?? null;
    if (u) u.lastSeenAt = now;
    return u;
  }

  async rotateOAuthRefreshToken(input: {
    clientId?: string;
    oldRefreshTokenHash: string;
    newAccessTokenHash: string;
    newRefreshTokenHash: string;
    accessExpiresAt: string;
    refreshExpiresAt: string;
  }): Promise<OAuthTokenRecord | null> {
    let found: (OAuthTokenRecord & { familyId: string }) | undefined;
    for (const tok of this.oauthTokens.values()) {
      if (tok.refreshTokenHash === input.oldRefreshTokenHash) {
        found = tok;
        break;
      }
    }
    if (!found || (input.clientId && input.clientId !== found.clientId)) return null;
    if (found.revoked) {
      for (const token of this.oauthTokens.values()) {
        if (token.familyId === found.familyId) token.revoked = true;
      }
      return null;
    }
    if (
      found.refreshExpiresAt &&
      new Date(found.refreshExpiresAt).getTime() <= Date.now()
    ) {
      return null;
    }
    if (this.oauthTokens.has(input.newAccessTokenHash) ||
        Array.from(this.oauthTokens.values()).some(token => token.refreshTokenHash === input.newRefreshTokenHash)) {
      throw new Error("Token replacement key collision.");
    }
    found.revoked = true;
    const now = new Date().toISOString();
    const next: OAuthTokenRecord = {
      accessTokenHash: input.newAccessTokenHash,
      refreshTokenHash: input.newRefreshTokenHash,
      clientId: found.clientId,
      userId: found.userId,
      scope: found.scope,
      resource: found.resource,
      accessExpiresAt: input.accessExpiresAt,
      refreshExpiresAt: input.refreshExpiresAt,
      revoked: false,
      createdAt: now,
      lastUsedAt: now,
    };
    this.oauthTokens.set(next.accessTokenHash, { ...next, familyId: found.familyId });
    return next;
  }

  async createMcpSession(input: {
    id: string;
    userId: string;
    activeSessionId: string | null;
    clientInfo: Record<string, unknown> | null;
    protocolVersion: string | null;
  }): Promise<McpSessionRecord> {
    const now = new Date().toISOString();
    const rec: McpSessionRecord = {
      ...input,
      createdAt: now,
      lastSeenAt: now,
    };
    this.mcpSessions.set(input.id, rec);
    return rec;
  }

  async getMcpSession(
    sessionId: string,
    userId: string,
  ): Promise<McpSessionRecord | null> {
    const rec = this.mcpSessions.get(sessionId);
    if (!rec || rec.userId !== userId) return null;
    return rec;
  }

  async touchMcpSession(sessionId: string, userId: string): Promise<void> {
    const rec = this.mcpSessions.get(sessionId);
    if (rec && rec.userId === userId) {
      rec.lastSeenAt = new Date().toISOString();
    }
  }

  async setMcpSessionActiveRoom(
    sessionId: string,
    userId: string,
    activeSessionId: string | null,
  ): Promise<void> {
    const rec = this.mcpSessions.get(sessionId);
    if (rec && rec.userId === userId) {
      rec.activeSessionId = activeSessionId;
      rec.lastSeenAt = new Date().toISOString();
    }
  }

  async deleteMcpSession(sessionId: string, userId: string): Promise<boolean> {
    const rec = this.mcpSessions.get(sessionId);
    if (!rec || rec.userId !== userId) return false;
    return this.mcpSessions.delete(sessionId);
  }

  async createPeerSession(input: {
    creatorUserId: string;
    name: string;
  }): Promise<PeerSessionRecord> {
    let code = mintPairingCode();
    for (let retries = 0; ; retries++) {
      const collision = [...this.peerSessions.values()].some(
        (s) => s.code === code && s.status === "active",
      );
      if (!collision) break;
      if (retries === 20) throw new Error("Unable to allocate a unique pairing code.");
      code = mintPairingCode();
    }
    const now = new Date().toISOString();
    const id = randomId("ses");
    const rec: PeerSessionRecord = {
      id,
      code,
      name: input.name,
      createdByUserId: input.creatorUserId,
      status: "active",
      createdAt: now,
      updatedAt: now,
    };
    this.peerSessions.set(id, rec);
    this.peerMembers.set(id, [
      {
        userId: input.creatorUserId,
        role: "owner",
        joinedAt: now,
        lastSeenAt: now,
      },
    ]);
    await this.setUserActiveSession(input.creatorUserId, id);
    return rec;
  }

  async getPeerSessionById(sessionId: string): Promise<PeerSessionRecord | null> {
    const s = this.peerSessions.get(sessionId);
    if (!s || s.status !== "active") return null;
    return s;
  }

  async getPeerSessionByCode(code: string): Promise<PeerSessionRecord | null> {
    const norm = normalizePairingCode(code);
    for (const s of this.peerSessions.values()) {
      if (s.code === norm && s.status === "active") return s;
    }
    return null;
  }

  async joinPeerSession(
    sessionId: string,
    userId: string,
  ): Promise<PeerSessionRecord> {
    const s = this.peerSessions.get(sessionId);
    if (!s || s.status !== "active") {
      throw new Error("Peer session not found or no longer active.");
    }
    const now = new Date().toISOString();
    const list = this.peerMembers.get(sessionId) ?? [];
    const existing = list.find((m) => m.userId === userId);
    if (existing) {
      existing.lastSeenAt = now;
    } else {
      list.push({
        userId,
        role: "member",
        joinedAt: now,
        lastSeenAt: now,
      });
      this.peerMembers.set(sessionId, list);
    }
    s.updatedAt = now;
    await this.setUserActiveSession(userId, sessionId);
    return s;
  }

  async leavePeerSession(
    sessionId: string,
    userId: string,
  ): Promise<{ remainingMembers: number; nextActiveSessionId: string | null }> {
    const list = (this.peerMembers.get(sessionId) ?? []).filter(
      (m) => m.userId !== userId,
    );
    this.peerMembers.set(sessionId, list);
    if (list.length === 0) {
      const s = this.peerSessions.get(sessionId);
      if (s) s.status = "closed";
    }
    const remainingUserSessions = await this.listUserPeerSessions(userId);
    const nextActive = remainingUserSessions[0]?.id ?? null;
    await this.setUserActiveSession(userId, nextActive);
    return { remainingMembers: list.length, nextActiveSessionId: nextActive };
  }

  async listPeerSessionMembers(
    sessionId: string,
  ): Promise<PeerSessionMemberRecord[]> {
    const list = this.peerMembers.get(sessionId) ?? [];
    const out: PeerSessionMemberRecord[] = [];
    for (const m of list) {
      const u = this.users.get(m.userId);
      if (!u) continue;
      const lastSeenAt =
        u.lastSeenAt && u.lastSeenAt > m.lastSeenAt
          ? u.lastSeenAt
          : m.lastSeenAt;
      out.push({
        sessionId,
        userId: m.userId,
        handle: u.githubLogin,
        displayName: u.displayName,
        avatarUrl: u.avatarUrl,
        role: m.role,
        joinedAt: m.joinedAt,
        lastSeenAt,
      });
    }
    out.sort((a, b) => a.joinedAt.localeCompare(b.joinedAt));
    return out;
  }

  async listUserPeerSessions(userId: string): Promise<UserPeerSessionSummary[]> {
    const u = this.users.get(userId);
    const activeId = u?.activeSessionId ?? null;
    const out: UserPeerSessionSummary[] = [];
    for (const [sid, members] of this.peerMembers.entries()) {
      const me = members.find((m) => m.userId === userId);
      if (!me) continue;
      const s = this.peerSessions.get(sid);
      if (!s || s.status !== "active") continue;
      out.push({
        ...s,
        role: me.role,
        joinedAt: me.joinedAt,
        memberCount: members.length,
        isActive: s.id === activeId,
      });
    }
    out.sort((a, b) => b.joinedAt.localeCompare(a.joinedAt));
    return out;
  }

  async createPeerCheckpoint(input: {
    id?: string;
    sessionId?: string | null;
    repo?: string | null;
    userId: string;
    title: string;
    summary: string;
    decisions: string[];
    openQuestions: string[];
    files: string[];
    branch: string;
  }): Promise<PeerCheckpointRecord> {
    if (input.id) {
      const existing = this.checkpoints.find(cp => cp.id === input.id);
      if (existing) return verifyCheckpointReplay(existing, input);
    }
    const u = this.users.get(input.userId);
    const now = new Date().toISOString();
    const rec: PeerCheckpointRecord = {
      id: input.id ?? randomId("cp"),
      sessionId: input.sessionId ?? null,
      repo: input.repo ? normalizeRepoSlug(input.repo) : null,
      userId: input.userId,
      handle: u?.githubLogin ?? "unknown",
      displayName: u?.displayName ?? null,
      title: input.title,
      summary: input.summary,
      decisions: input.decisions,
      openQuestions: input.openQuestions,
      files: input.files,
      branch: input.branch,
      createdAt: now,
      updatedAt: now,
    };
    this.checkpoints.unshift(rec);
    return rec;
  }

  async latestRoomCheckpoint(sessionId: string, userId: string): Promise<PeerCheckpointRecord | null> {
    return this.checkpoints.find(cp => cp.sessionId === sessionId && cp.userId === userId) ?? null;
  }

  async listPeerCheckpointsForSession(
    sessionId: string,
  ): Promise<PeerCheckpointRecord[]> {
    return this.checkpoints
      .filter((c) => c.sessionId === sessionId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async listPeerCheckpointsForRepo(repo: string): Promise<PeerCheckpointRecord[]> {
    const norm = normalizeRepoSlug(repo);
    return this.checkpoints
      .filter((c) => c.repo === norm)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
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
    this.accessCache.set(key, { allowed: allowed, expiresAt: expiresAt.toISOString() });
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
          lastSeenAt: user.lastSeenAt ?? snap.updatedAt,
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
      lastSeenAt: user.lastSeenAt ?? snap.updatedAt,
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

  async listSessionDecisionMemories(
    sessionId: string,
    targetUserId?: string,
  ): Promise<DecisionMemoryRecord[]> {
    return this.memories
      .filter(
        (m) =>
          m.sessionId === sessionId &&
          (!targetUserId || m.userId === targetUserId),
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async createInboxQuestion(input: {
    repo: string;
    fromUserId: string;
    toUserId: string;
    question: string;
  }): Promise<InboxQuestionRecord> {
    return this.createScopedInboxQuestion({
      repo: input.repo,
      sessionId: null,
      broadcastSessionId: null,
      fromUserId: input.fromUserId,
      toUserId: input.toUserId,
      question: input.question,
    });
  }

  async createScopedInboxQuestion(input: {
    repo: string;
    sessionId?: string | null;
    broadcastSessionId?: string | null;
    fromUserId: string;
    toUserId: string;
    question: string;
  }): Promise<InboxQuestionRecord> {
    const id = randomId("q");
    const createdAt = new Date().toISOString();
    const normalizedRepo = input.sessionId
      ? `session:${input.sessionId}`
      : normalizeRepoSlug(input.repo);
    const raw = {
      id,
      repo: normalizedRepo,
      sessionId: input.sessionId ?? null,
      broadcastSessionId: input.broadcastSessionId ?? null,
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
      toGithubLogin: input.broadcastSessionId
        ? "all"
        : (toUser?.githubLogin ?? "unknown"),
    };
  }

  async listInboxQuestionsForUser(
    userId: string,
  ): Promise<InboxQuestionRecord[]> {
    return this.listScopedInboxQuestionsForUser({ userId });
  }

  async listScopedInboxQuestionsForUser(input: {
    userId: string;
    sessionId?: string | null;
    repo?: string | null;
  }): Promise<InboxQuestionRecord[]> {
    const userRooms = new Set(
      (await this.listUserPeerSessions(input.userId)).map((s) => s.id),
    );
    const normRepo = input.repo ? normalizeRepoSlug(input.repo) : null;
    const list: InboxQuestionRecord[] = [];

    for (const q of this.inbox.values()) {
      if (input.sessionId && q.sessionId !== input.sessionId) continue;
      if (normRepo && q.repo !== normRepo) continue;

      const isDirectToMe = !q.broadcastSessionId && q.toUserId === input.userId;
      const isBroadcastToMyRoom =
        Boolean(q.broadcastSessionId) &&
        q.fromUserId !== input.userId &&
        userRooms.has(q.broadcastSessionId!);

      if (!isDirectToMe && !isBroadcastToMyRoom) continue;

      const myReply = this.inboxReplies.get(`${q.id}:${input.userId}`);
      const effectiveStatus = q.broadcastSessionId
        ? myReply !== undefined
          ? "answered"
          : "pending"
        : q.status;

      const fromUser = this.users.get(q.fromUserId);
      const toUser = this.users.get(q.toUserId);
      list.push({
        ...q,
        status: effectiveStatus,
        answer: myReply ?? q.answer,
        fromGithubLogin: fromUser?.githubLogin ?? "unknown",
        toGithubLogin: q.broadcastSessionId
          ? "all"
          : (toUser?.githubLogin ?? "unknown"),
      });
    }

    list.sort((a, b) => {
      if (a.status !== b.status) {
        return a.status === "pending" ? -1 : 1;
      }
      return b.createdAt.localeCompare(a.createdAt);
    });
    return list;
  }

  async countPendingInboxForUser(input: {
    userId: string;
    activeSessionId?: string | null;
  }): Promise<number> {
    const userRooms = new Set(
      (await this.listUserPeerSessions(input.userId)).map((s) => s.id),
    );
    if (input.activeSessionId) {
      userRooms.add(input.activeSessionId);
    }
    let count = 0;
    for (const q of this.inbox.values()) {
      if (!q.broadcastSessionId) {
        if (q.toUserId === input.userId && q.status === "pending") {
          count++;
        }
      } else if (
        q.fromUserId !== input.userId &&
        userRooms.has(q.broadcastSessionId) &&
        !this.inboxReplies.has(`${q.id}:${input.userId}`)
      ) {
        count++;
      }
    }
    return count;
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
    if (!q) {
      throw new Error(`Inbox question "${input.questionId}" not found.`);
    }
    if (!q.broadcastSessionId) {
      if (q.toUserId !== input.toUserId) {
        throw new Error(`Inbox question "${input.questionId}" not found.`);
      }
    } else {
      if (q.fromUserId === input.toUserId) {
        throw new Error("Cannot reply to your own broadcast question.");
      }
      const members = this.peerMembers.get(q.broadcastSessionId) ?? [];
      if (!members.some((m) => m.userId === input.toUserId)) {
        throw new Error(`Inbox question "${input.questionId}" not found.`);
      }
    }

    const now = new Date().toISOString();
    q.status = "answered";
    q.answer = input.answer;
    q.answeredAt = now;
    this.inboxReplies.set(`${q.id}:${input.toUserId}`, input.answer);

    const toUser = this.users.get(input.toUserId);
    const memory: DecisionMemoryRecord = {
      id: randomId("mem"),
      userId: input.toUserId,
      handle: toUser?.githubLogin ?? "unknown",
      repo: q.repo,
      sessionId: q.sessionId,
      question: q.question,
      answer: input.answer,
      sourceQuestionId: q.id,
      createdAt: now,
    };
    this.memories.push(memory);

    const fromUser = this.users.get(q.fromUserId);
    return {
      question: {
        ...q,
        fromGithubLogin: fromUser?.githubLogin ?? "unknown",
        toGithubLogin: q.broadcastSessionId
          ? "all"
          : (toUser?.githubLogin ?? "unknown"),
      },
      memory,
    };
  }
}

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}

export interface D1DatabaseLike {
  batch?(statements: D1PreparedStatementLike[]): Promise<unknown>;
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
      encryptedGithubToken: String(row.encrypted_github_token ?? ""),
      updatedAt: String(row.updated_at),
      recoveryKeyHash: row.recovery_key_hash
        ? String(row.recovery_key_hash)
        : null,
      activeSessionId: row.active_session_id
        ? String(row.active_session_id)
        : null,
      lastSeenAt: row.last_seen_at ? String(row.last_seen_at) : null,
      authMethod: row.auth_method === "handle" ? "handle" : "github",
    };
  }

  async getOrCreateSystemSecret(key: string): Promise<string> {
    const existing = await this.db
      .prepare(`SELECT value FROM system_secrets WHERE key = ? LIMIT 1`)
      .bind(key)
      .first<{ value: string }>();
    if (existing?.value) {
      return existing.value;
    }
    const candidate = generateRandomHexSecret(32);
    const now = new Date().toISOString();
    await this.db
      .prepare(
        `INSERT OR IGNORE INTO system_secrets (key, value, created_at) VALUES (?, ?, ?)`,
      )
      .bind(key, candidate, now)
      .run();
    const row = await this.db
      .prepare(`SELECT value FROM system_secrets WHERE key = ? LIMIT 1`)
      .bind(key)
      .first<{ value: string }>();
    return row?.value ?? candidate;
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
        `INSERT INTO users (id, github_id, github_login, display_name, avatar_url, encrypted_github_token, updated_at, last_seen_at, auth_method)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'github')
         ON CONFLICT (github_id) DO UPDATE SET
           github_login = excluded.github_login,
           display_name = excluded.display_name,
           avatar_url = excluded.avatar_url,
           encrypted_github_token = excluded.encrypted_github_token,
           updated_at = excluded.updated_at,
           last_seen_at = excluded.last_seen_at,
           auth_method = 'github'`,
      )
      .bind(
        id,
        input.githubId,
        input.githubLogin,
        input.displayName,
        input.avatarUrl,
        input.encryptedGithubToken,
        now,
        now,
      )
      .run();

    const row = await this.db
      .prepare(`SELECT * FROM users WHERE github_id = ? LIMIT 1`)
      .bind(input.githubId)
      .first<Record<string, unknown>>();
    return this.mapUser(row!);
  }

  async createQuickHandleUser(input: {
    handle: string;
    displayName: string | null;
    recoveryKeyHash: string;
  }): Promise<UserRecord> {
    const clean = input.handle.trim().toLowerCase();
    const id = randomId("usr");
    const negId = randomNegativeUserIdNumber();
    const now = new Date().toISOString();
    await this.db
      .prepare(
        `INSERT INTO users (
           id, github_id, github_login, display_name, avatar_url,
           encrypted_github_token, updated_at, recovery_key_hash,
           active_session_id, last_seen_at, auth_method
         ) VALUES (?, ?, ?, ?, NULL, '', ?, ?, NULL, ?, 'handle')`,
      )
      .bind(id, negId, clean, input.displayName, now, input.recoveryKeyHash, now)
      .run();

    const row = await this.db
      .prepare(`SELECT * FROM users WHERE id = ? LIMIT 1`)
      .bind(id)
      .first<Record<string, unknown>>();
    return this.mapUser(row!);
  }

  async getUserById(userId: string): Promise<UserRecord | null> {
    const row = await this.db
      .prepare(`SELECT * FROM users WHERE id = ? LIMIT 1`)
      .bind(userId)
      .first<Record<string, unknown>>();
    return row ? this.mapUser(row) : null;
  }

  async getUserByLogin(githubLogin: string): Promise<UserRecord | null> {
    const clean = githubLogin.trim().replace(/^@+/, "");
    const row = await this.db
      .prepare(`SELECT * FROM users WHERE LOWER(github_login) = LOWER(?) LIMIT 1`)
      .bind(clean)
      .first<Record<string, unknown>>();
    return row ? this.mapUser(row) : null;
  }

  async getUserByGithubId(githubId: number): Promise<UserRecord | null> {
    const row = await this.db
      .prepare(`SELECT * FROM users WHERE github_id = ? LIMIT 1`)
      .bind(githubId)
      .first<Record<string, unknown>>();
    return row ? this.mapUser(row) : null;
  }

  async updateUserRecoveryKeyHash(
    userId: string,
    recoveryKeyHash: string,
  ): Promise<void> {
    const now = new Date().toISOString();
    await this.db
      .prepare(
        `UPDATE users SET recovery_key_hash = ?, updated_at = ? WHERE id = ?`,
      )
      .bind(recoveryKeyHash, now, userId)
      .run();
  }

  async linkGithubToUser(input: {
    userId: string;
    githubId: number;
    githubLogin: string;
    displayName: string | null;
    avatarUrl: string | null;
    encryptedGithubToken: string;
  }): Promise<UserRecord> {
    const now = new Date().toISOString();
    await this.db
      .prepare(
        `UPDATE users SET
           github_id = ?,
           github_login = ?,
           display_name = COALESCE(?, display_name),
           avatar_url = COALESCE(?, avatar_url),
           encrypted_github_token = ?,
           auth_method = 'github',
           last_seen_at = ?,
           updated_at = ?
         WHERE id = ?`,
      )
      .bind(
        input.githubId,
        input.githubLogin,
        input.displayName,
        input.avatarUrl,
        input.encryptedGithubToken,
        now,
        now,
        input.userId,
      )
      .run();
    const row = await this.db
      .prepare(`SELECT * FROM users WHERE id = ? LIMIT 1`)
      .bind(input.userId)
      .first<Record<string, unknown>>();
    return this.mapUser(row!);
  }

  async touchUserLastSeen(userId: string): Promise<void> {
    const now = new Date().toISOString();
    await this.db
      .prepare(`UPDATE users SET last_seen_at = ? WHERE id = ?`)
      .bind(now, userId)
      .run();
  }

  async setUserActiveSession(
    userId: string,
    sessionId: string | null,
  ): Promise<void> {
    const now = new Date().toISOString();
    await this.db
      .prepare(
        `UPDATE users SET active_session_id = ?, updated_at = ? WHERE id = ?`,
      )
      .bind(sessionId, now, userId)
      .run();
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
    await this.db
      .prepare(`UPDATE users SET last_seen_at = ? WHERE id = ?`)
      .bind(now, tok.user_id)
      .run();
    const row = await this.db
      .prepare(`SELECT * FROM users WHERE id = ? LIMIT 1`)
      .bind(tok.user_id)
      .first<Record<string, unknown>>();
    return row ? this.mapUser(row) : null;
  }

  async createOAuthClient(
    input: OAuthClientRecord,
  ): Promise<OAuthClientRecord> {
    await this.db
      .prepare(
        `INSERT INTO oauth_clients (
           client_id, client_secret_hash, client_name, redirect_uris_json,
           grant_types_json, response_types_json, token_endpoint_auth_method,
           scope, client_uri, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        input.clientId,
        input.clientSecretHash,
        input.clientName,
        JSON.stringify(input.redirectUris),
        JSON.stringify(input.grantTypes),
        JSON.stringify(input.responseTypes),
        input.tokenEndpointAuthMethod,
        input.scope,
        input.clientUri,
        input.createdAt,
      )
      .run();
    return input;
  }

  async getOAuthClient(clientId: string): Promise<OAuthClientRecord | null> {
    const row = await this.db
      .prepare(`SELECT * FROM oauth_clients WHERE client_id = ? LIMIT 1`)
      .bind(clientId)
      .first<Record<string, unknown>>();
    if (!row) return null;
    return {
      clientId: String(row.client_id),
      clientSecretHash: row.client_secret_hash
        ? String(row.client_secret_hash)
        : null,
      clientName: String(row.client_name),
      redirectUris: parseJsonSafe(row.redirect_uris_json, []),
      grantTypes: parseJsonSafe(row.grant_types_json, ["authorization_code"]),
      responseTypes: parseJsonSafe(row.response_types_json, ["code"]),
      tokenEndpointAuthMethod: String(row.token_endpoint_auth_method || "none"),
      scope: String(row.scope || "mcp:tools"),
      clientUri: row.client_uri ? String(row.client_uri) : null,
      createdAt: Number(row.created_at),
    };
  }

  async createOAuthAuthCode(input: {
    codeHash: string;
    clientId: string;
    userId: string;
    redirectUri: string;
    codeChallenge: string;
    codeChallengeMethod: string;
    scope: string;
    resource: string | null;
    expiresAt: string;
  }): Promise<void> {
    const now = new Date().toISOString();
    await this.db
      .prepare(
        `INSERT INTO oauth_auth_codes (
           code_hash, client_id, user_id, redirect_uri, code_challenge,
           code_challenge_method, scope, resource, used, expires_at, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      )
      .bind(
        input.codeHash,
        input.clientId,
        input.userId,
        input.redirectUri,
        input.codeChallenge,
        input.codeChallengeMethod,
        input.scope,
        input.resource,
        input.expiresAt,
        now,
      )
      .run();
  }

  async consumeOAuthAuthCode(
    codeHash: string,
  ): Promise<OAuthAuthCodeRecord | null> {
    const now = new Date().toISOString();
    const row = await this.db
      .prepare(
        `UPDATE oauth_auth_codes
         SET used = 1
         WHERE code_hash = ? AND used = 0 AND expires_at > ?
         RETURNING *`,
      )
      .bind(codeHash, now)
      .first<Record<string, unknown>>();
    if (!row) return null;
    return {
      codeHash: String(row.code_hash),
      clientId: String(row.client_id),
      userId: String(row.user_id),
      redirectUri: String(row.redirect_uri),
      codeChallenge: String(row.code_challenge),
      codeChallengeMethod: String(row.code_challenge_method),
      scope: String(row.scope),
      resource: row.resource ? String(row.resource) : null,
      used: true,
      expiresAt: String(row.expires_at),
      createdAt: String(row.created_at),
    };
  }

  async createOAuthTokenPair(input: {
    accessTokenHash: string;
    refreshTokenHash: string;
    clientId: string;
    userId: string;
    scope: string;
    resource: string | null;
    accessExpiresAt: string;
    refreshExpiresAt: string;
  }): Promise<void> {
    const now = new Date().toISOString();
    await this.db
      .prepare(
        `INSERT INTO oauth_tokens (
           access_token_hash, refresh_token_hash, client_id, user_id,
           scope, resource, access_expires_at, refresh_expires_at,
           revoked, created_at, last_used_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      )
      .bind(
        input.accessTokenHash,
        input.refreshTokenHash,
        input.clientId,
        input.userId,
        input.scope,
        input.resource,
        input.accessExpiresAt,
        input.refreshExpiresAt,
        now,
        now,
      )
      .run();
  }

  async getUserByAccessTokenHash(
    accessTokenHash: string,
  ): Promise<UserRecord | null> {
    const now = new Date().toISOString();
    const tok = await this.db
      .prepare(
        `SELECT user_id FROM oauth_tokens
         WHERE access_token_hash = ? AND revoked = 0 AND access_expires_at > ?
         LIMIT 1`,
      )
      .bind(accessTokenHash, now)
      .first<{ user_id: string }>();
    if (!tok) return null;
    await this.db
      .prepare(
        `UPDATE oauth_tokens SET last_used_at = ? WHERE access_token_hash = ?`,
      )
      .bind(now, accessTokenHash)
      .run();
    await this.db
      .prepare(`UPDATE users SET last_seen_at = ? WHERE id = ?`)
      .bind(now, tok.user_id)
      .run();
    const row = await this.db
      .prepare(`SELECT * FROM users WHERE id = ? LIMIT 1`)
      .bind(tok.user_id)
      .first<Record<string, unknown>>();
    return row ? this.mapUser(row) : null;
  }

  async rotateOAuthRefreshToken(input: {
    clientId?: string;
    oldRefreshTokenHash: string;
    newAccessTokenHash: string;
    newRefreshTokenHash: string;
    accessExpiresAt: string;
    refreshExpiresAt: string;
  }): Promise<OAuthTokenRecord | null> {
    const now = new Date().toISOString();
    const row = await this.db
      .prepare(
        `UPDATE oauth_tokens
         SET family_id = COALESCE(family_id, access_token_hash),
             access_token_hash = ?, refresh_token_hash = ?, access_expires_at = ?,
             refresh_expires_at = ?, created_at = ?, last_used_at = ?
         WHERE refresh_token_hash = ? AND revoked = 0 AND ${predecessorTrigger}
           AND (refresh_expires_at IS NULL OR refresh_expires_at > ?)
           AND (? IS NULL OR client_id = ?)
         RETURNING *`,
      )
      .bind(input.newAccessTokenHash, input.newRefreshTokenHash, input.accessExpiresAt,
        input.refreshExpiresAt, now, now, input.oldRefreshTokenHash, now,
        input.clientId ?? null, input.clientId ?? null)
      .first<Record<string, unknown>>();
    if (!row) {
      const schema = await this.db.prepare(refreshSchemaQuery).first<{ ready: number }>();
      if (schema?.ready !== 1) throw new Error("D1 refresh schema unavailable");
      await this.db.prepare(
        `UPDATE oauth_tokens SET revoked = 1
         WHERE revoked = 0 AND family_id = (
           SELECT family_id FROM oauth_tokens WHERE refresh_token_hash = ? AND revoked = 1
             AND (? IS NULL OR client_id = ?)
         )`,
      ).bind(input.oldRefreshTokenHash, input.clientId ?? null, input.clientId ?? null).run();
      return null;
    }

    const clientId = String(row.client_id);
    const userId = String(row.user_id);
    const scope = String(row.scope || "mcp:tools");
    const resource = row.resource ? String(row.resource) : null;

    return {
      accessTokenHash: input.newAccessTokenHash,
      refreshTokenHash: input.newRefreshTokenHash,
      clientId,
      userId,
      scope,
      resource,
      accessExpiresAt: input.accessExpiresAt,
      refreshExpiresAt: input.refreshExpiresAt,
      revoked: false,
      createdAt: now,
      lastUsedAt: now,
    };
  }

  async createMcpSession(input: {
    id: string;
    userId: string;
    activeSessionId: string | null;
    clientInfo: Record<string, unknown> | null;
    protocolVersion: string | null;
  }): Promise<McpSessionRecord> {
    const now = new Date().toISOString();
    await this.db
      .prepare(
        `INSERT INTO mcp_sessions (
           id, user_id, active_session_id, client_info_json,
           protocol_version, created_at, last_seen_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        input.id,
        input.userId,
        input.activeSessionId,
        input.clientInfo ? JSON.stringify(input.clientInfo) : null,
        input.protocolVersion,
        now,
        now,
      )
      .run();
    return {
      ...input,
      createdAt: now,
      lastSeenAt: now,
    };
  }

  async getMcpSession(
    sessionId: string,
    userId: string,
  ): Promise<McpSessionRecord | null> {
    const row = await this.db
      .prepare(
        `SELECT * FROM mcp_sessions WHERE id = ? AND user_id = ? LIMIT 1`,
      )
      .bind(sessionId, userId)
      .first<Record<string, unknown>>();
    if (!row) return null;
    return {
      id: String(row.id),
      userId: String(row.user_id),
      activeSessionId: row.active_session_id
        ? String(row.active_session_id)
        : null,
      clientInfo: parseJsonSafe(row.client_info_json, null),
      protocolVersion: row.protocol_version
        ? String(row.protocol_version)
        : null,
      createdAt: String(row.created_at),
      lastSeenAt: String(row.last_seen_at),
    };
  }

  async touchMcpSession(sessionId: string, userId: string): Promise<void> {
    const now = new Date().toISOString();
    await this.db
      .prepare(
        `UPDATE mcp_sessions SET last_seen_at = ? WHERE id = ? AND user_id = ?`,
      )
      .bind(now, sessionId, userId)
      .run();
  }

  async setMcpSessionActiveRoom(
    sessionId: string,
    userId: string,
    activeSessionId: string | null,
  ): Promise<void> {
    const now = new Date().toISOString();
    await this.db
      .prepare(
        `UPDATE mcp_sessions
         SET active_session_id = ?, last_seen_at = ?
         WHERE id = ? AND user_id = ?`,
      )
      .bind(activeSessionId, now, sessionId, userId)
      .run();
  }

  async deleteMcpSession(sessionId: string, userId: string): Promise<boolean> {
    const row = await this.db
      .prepare(
        `DELETE FROM mcp_sessions WHERE id = ? AND user_id = ? RETURNING id`,
      )
      .bind(sessionId, userId)
      .first<{ id: string }>();
    return Boolean(row?.id);
  }

  private mapPeerSession(row: Record<string, unknown>): PeerSessionRecord {
    return {
      id: String(row.id),
      code: String(row.code),
      name: String(row.name),
      createdByUserId: String(row.created_by_user_id),
      status: row.status === "closed" ? "closed" : "active",
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  async createPeerSession(input: {
    creatorUserId: string;
    name: string;
  }): Promise<PeerSessionRecord> {
    let code = mintPairingCode();
    for (let i = 0; i < 20; i++) {
      const existing = await this.db
        .prepare(`SELECT id FROM peer_sessions WHERE code = ? LIMIT 1`)
        .bind(code)
        .first<{ id: string }>();
      if (!existing) break;
      code = mintPairingCode();
    }
    const id = randomId("ses");
    const now = new Date().toISOString();
    await this.db
      .prepare(
        `INSERT INTO peer_sessions (id, code, name, created_by_user_id, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'active', ?, ?)`,
      )
      .bind(id, code, input.name, input.creatorUserId, now, now)
      .run();
    await this.db
      .prepare(
        `INSERT INTO peer_session_members (session_id, user_id, role, joined_at, last_seen_at)
         VALUES (?, ?, 'owner', ?, ?)`,
      )
      .bind(id, input.creatorUserId, now, now)
      .run();
    await this.setUserActiveSession(input.creatorUserId, id);
    return {
      id,
      code,
      name: input.name,
      createdByUserId: input.creatorUserId,
      status: "active",
      createdAt: now,
      updatedAt: now,
    };
  }

  async getPeerSessionById(sessionId: string): Promise<PeerSessionRecord | null> {
    const row = await this.db
      .prepare(
        `SELECT * FROM peer_sessions WHERE id = ? AND status = 'active' LIMIT 1`,
      )
      .bind(sessionId)
      .first<Record<string, unknown>>();
    return row ? this.mapPeerSession(row) : null;
  }

  async getPeerSessionByCode(code: string): Promise<PeerSessionRecord | null> {
    const norm = normalizePairingCode(code);
    const row = await this.db
      .prepare(
        `SELECT * FROM peer_sessions WHERE code = ? AND status = 'active' LIMIT 1`,
      )
      .bind(norm)
      .first<Record<string, unknown>>();
    return row ? this.mapPeerSession(row) : null;
  }

  async joinPeerSession(
    sessionId: string,
    userId: string,
  ): Promise<PeerSessionRecord> {
    const session = await this.getPeerSessionById(sessionId);
    if (!session) {
      throw new Error("Peer session not found or no longer active.");
    }
    const now = new Date().toISOString();
    await this.db
      .prepare(
        `INSERT INTO peer_session_members (session_id, user_id, role, joined_at, last_seen_at)
         VALUES (?, ?, 'member', ?, ?)
         ON CONFLICT (session_id, user_id) DO UPDATE SET last_seen_at = excluded.last_seen_at`,
      )
      .bind(sessionId, userId, now, now)
      .run();
    await this.db
      .prepare(`UPDATE peer_sessions SET updated_at = ? WHERE id = ?`)
      .bind(now, sessionId)
      .run();
    await this.setUserActiveSession(userId, sessionId);
    return { ...session, updatedAt: now };
  }

  async leavePeerSession(
    sessionId: string,
    userId: string,
  ): Promise<{ remainingMembers: number; nextActiveSessionId: string | null }> {
    await this.db
      .prepare(
        `DELETE FROM peer_session_members WHERE session_id = ? AND user_id = ?`,
      )
      .bind(sessionId, userId)
      .run();

    const cntRow = await this.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM peer_session_members WHERE session_id = ?`,
      )
      .bind(sessionId)
      .first<{ cnt: number }>();
    const remainingMembers = Number(cntRow?.cnt ?? 0);
    if (remainingMembers === 0) {
      // Prefix closed code so the 6-digit code can never block future sessions
      await this.db
        .prepare(
          `UPDATE peer_sessions SET status = 'closed', code = 'closed:' || id || ':' || code WHERE id = ?`,
        )
        .bind(sessionId)
        .run();
    }

    const remainingSessions = await this.listUserPeerSessions(userId);
    const nextActive = remainingSessions[0]?.id ?? null;
    await this.setUserActiveSession(userId, nextActive);
    return { remainingMembers, nextActiveSessionId: nextActive };
  }

  async listPeerSessionMembers(
    sessionId: string,
  ): Promise<PeerSessionMemberRecord[]> {
    const { results } = await this.db
      .prepare(
        `SELECT m.*, u.github_login, u.display_name, u.avatar_url, u.last_seen_at AS user_last_seen
         FROM peer_session_members m
         JOIN users u ON u.id = m.user_id
         WHERE m.session_id = ?
         ORDER BY m.joined_at ASC`,
      )
      .bind(sessionId)
      .all<Record<string, unknown>>();
    return results.map((r) => {
      const mSeen = String(r.last_seen_at);
      const uSeen = r.user_last_seen ? String(r.user_last_seen) : "";
      return {
        sessionId: String(r.session_id),
        userId: String(r.user_id),
        handle: String(r.github_login),
        displayName: r.display_name ? String(r.display_name) : null,
        avatarUrl: r.avatar_url ? String(r.avatar_url) : null,
        role: r.role === "owner" ? "owner" : "member",
        joinedAt: String(r.joined_at),
        lastSeenAt: uSeen > mSeen ? uSeen : mSeen,
      };
    });
  }

  async listUserPeerSessions(userId: string): Promise<UserPeerSessionSummary[]> {
    const u = await this.getUserById(userId);
    const activeId = u?.activeSessionId ?? null;
    const { results } = await this.db
      .prepare(
        `SELECT s.*, m.role, m.joined_at,
                (SELECT COUNT(*) FROM peer_session_members pm WHERE pm.session_id = s.id) AS member_count
         FROM peer_session_members m
         JOIN peer_sessions s ON s.id = m.session_id
         WHERE m.user_id = ? AND s.status = 'active'
         ORDER BY m.joined_at DESC`,
      )
      .bind(userId)
      .all<Record<string, unknown>>();
    return results.map((r) => ({
      ...this.mapPeerSession(r),
      role: r.role === "owner" ? "owner" : "member",
      joinedAt: String(r.joined_at),
      memberCount: Number(r.member_count ?? 1),
      isActive: String(r.id) === activeId,
    }));
  }

  private mapCheckpoint(row: Record<string, unknown>): PeerCheckpointRecord {
    return {
      id: String(row.id),
      sessionId: row.session_id ? String(row.session_id) : null,
      repo: row.repo ? String(row.repo) : null,
      userId: String(row.user_id),
      handle: String(row.github_login),
      displayName: row.display_name ? String(row.display_name) : null,
      title: String(row.title),
      summary: String(row.summary),
      decisions: parseJsonSafe(row.decisions_json, []),
      openQuestions: parseJsonSafe(row.open_questions_json, []),
      files: parseJsonSafe(row.files_json, []),
      branch: String(row.branch),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  async createPeerCheckpoint(input: {
    id?: string;
    sessionId?: string | null;
    repo?: string | null;
    userId: string;
    title: string;
    summary: string;
    decisions: string[];
    openQuestions: string[];
    files: string[];
    branch: string;
  }): Promise<PeerCheckpointRecord> {
    const id = input.id ?? randomId("cp");
    const now = new Date().toISOString();
    const sessionId = input.sessionId ?? null;
    const repo = input.repo ? normalizeRepoSlug(input.repo) : null;

    const resumable = input.id && !this.db.batch;
    const checkpoint = this.db
      .prepare(
        `INSERT INTO peer_checkpoints (
           id, session_id, repo, user_id, title, summary,
           decisions_json, open_questions_json, files_json, branch,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ${resumable ? "ON CONFLICT(id) DO NOTHING" : ""}`,
      )
      .bind(
        id,
        sessionId,
        repo,
        input.userId,
        input.title,
        input.summary,
        JSON.stringify(input.decisions),
        JSON.stringify(input.openQuestions),
        JSON.stringify(input.files),
        input.branch,
        now,
        now,
      );

    // Without transactions the primary write may have succeeded previously.
    // Rebuild derived entries from the first committed payload on every retry.
    let saved: PeerCheckpointRecord | null = null;
    if (resumable) {
      await checkpoint.run();
      saved = await this.getCheckpoint(id);
      if (!saved) throw new Error("Checkpoint disappeared during share.");
      verifyCheckpointReplay(saved, input);
    }
    const content = saved ?? input;
    const searchEntry = this.db
      .prepare(
        `INSERT INTO peer_checkpoints_fts (
           checkpoint_id, session_id, repo, user_id,
           title, summary, decisions_text, open_questions_text, files_text
         ) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
         ${resumable ? "WHERE NOT EXISTS (SELECT 1 FROM peer_checkpoints_fts WHERE checkpoint_id = ?1)" : ""}`,
      )
      .bind(
        id, sessionId ?? "", repo ?? "", input.userId, content.title, content.summary,
        content.decisions.join(" "), content.openQuestions.join(" "), content.files.join(" "),
      );

    const writes = saved ? [searchEntry] : [checkpoint, searchEntry];
    if (sessionId) {
      const timestamp = saved?.createdAt ?? now;
      writes.push(
        this.db.prepare(
          `UPDATE peer_session_members SET last_seen_at = MAX(last_seen_at, ?) WHERE session_id = ? AND user_id = ?`,
        ).bind(timestamp, sessionId, input.userId),
        this.db.prepare(`UPDATE peer_sessions SET updated_at = MAX(updated_at, ?) WHERE id = ?`).bind(timestamp, sessionId),
      );
    }
    if (this.db.batch) {
      try {
        await this.db.batch(writes);
      } catch (error) {
        // A committed batch is authoritative even if its acknowledgement was lost.
        const saved = input.id && await this.getCheckpoint(id);
        if (saved) return verifyCheckpointReplay(saved, input);
        throw error;
      }
    } else {
      for (const statement of writes) await statement.run();
    }

    return saved ?? (await this.getCheckpoint(id))!;
  }

  private async getCheckpoint(id: string): Promise<PeerCheckpointRecord | null> {
    const row = await this.db
      .prepare(
        `SELECT c.*, u.github_login, u.display_name
         FROM peer_checkpoints c
         JOIN users u ON u.id = c.user_id
         WHERE c.id = ? LIMIT 1`,
      )
      .bind(id)
      .first<Record<string, unknown>>();
    return row ? this.mapCheckpoint(row) : null;
  }

  async latestRoomCheckpoint(sessionId: string, userId: string): Promise<PeerCheckpointRecord | null> {
    const row = await this.db.prepare(
      `SELECT c.*, u.github_login, u.display_name FROM peer_checkpoints c JOIN users u ON u.id = c.user_id
       WHERE c.session_id = ? AND c.user_id = ? ORDER BY c.created_at DESC, c.rowid DESC LIMIT 1`,
    ).bind(sessionId, userId).first<Record<string, unknown>>();
    return row ? this.mapCheckpoint(row) : null;
  }

  async listPeerCheckpointsForSession(
    sessionId: string,
  ): Promise<PeerCheckpointRecord[]> {
    const { results } = await this.db
      .prepare(
        `SELECT c.*, u.github_login, u.display_name
         FROM peer_checkpoints c
         JOIN users u ON u.id = c.user_id
         WHERE c.session_id = ?
         ORDER BY c.created_at DESC, c.rowid DESC
         LIMIT 100`,
      )
      .bind(sessionId)
      .all<Record<string, unknown>>();
    return results.map((r) => this.mapCheckpoint(r));
  }

  async listPeerCheckpointsForRepo(repo: string): Promise<PeerCheckpointRecord[]> {
    const norm = normalizeRepoSlug(repo);
    const { results } = await this.db
      .prepare(
        `SELECT c.*, u.github_login, u.display_name
         FROM peer_checkpoints c
         JOIN users u ON u.id = c.user_id
         WHERE c.repo = ?
         ORDER BY c.created_at DESC, c.rowid DESC
         LIMIT 100`,
      )
      .bind(norm)
      .all<Record<string, unknown>>();
    return results.map((r) => this.mapCheckpoint(r));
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
      lastSeenAt: row.last_seen_at
        ? String(row.last_seen_at)
        : String(row.updated_at),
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
        `SELECT s.*, u.github_login, u.display_name, u.avatar_url, u.last_seen_at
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
        `SELECT s.*, u.github_login, u.display_name, u.avatar_url, u.last_seen_at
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
        `SELECT m.*, u.github_login
         FROM decision_memories m
         JOIN users u ON u.id = m.user_id
         WHERE m.user_id = ? AND m.repo = ?
         ORDER BY m.created_at DESC LIMIT 50`,
      )
      .bind(userId, normalizedRepo)
      .all<Record<string, unknown>>();
    return results.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      handle: String(r.github_login),
      repo: String(r.repo),
      sessionId: r.session_id ? String(r.session_id) : null,
      question: String(r.question),
      answer: String(r.answer),
      sourceQuestionId: r.source_question_id
        ? String(r.source_question_id)
        : null,
      createdAt: String(r.created_at),
    }));
  }

  async listSessionDecisionMemories(
    sessionId: string,
    targetUserId?: string,
  ): Promise<DecisionMemoryRecord[]> {
    const stmt = targetUserId
      ? this.db
          .prepare(
            `SELECT m.*, u.github_login
             FROM decision_memories m
             JOIN users u ON u.id = m.user_id
             WHERE m.session_id = ? AND m.user_id = ?
             ORDER BY m.created_at DESC LIMIT 50`,
          )
          .bind(sessionId, targetUserId)
      : this.db
          .prepare(
            `SELECT m.*, u.github_login
             FROM decision_memories m
             JOIN users u ON u.id = m.user_id
             WHERE m.session_id = ?
             ORDER BY m.created_at DESC LIMIT 50`,
          )
          .bind(sessionId);

    const { results } = await stmt.all<Record<string, unknown>>();
    return results.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      handle: String(r.github_login),
      repo: String(r.repo),
      sessionId: r.session_id ? String(r.session_id) : null,
      question: String(r.question),
      answer: String(r.answer),
      sourceQuestionId: r.source_question_id
        ? String(r.source_question_id)
        : null,
      createdAt: String(r.created_at),
    }));
  }

  async createInboxQuestion(input: {
    repo: string;
    fromUserId: string;
    toUserId: string;
    question: string;
  }): Promise<InboxQuestionRecord> {
    return this.createScopedInboxQuestion({
      repo: input.repo,
      sessionId: null,
      broadcastSessionId: null,
      fromUserId: input.fromUserId,
      toUserId: input.toUserId,
      question: input.question,
    });
  }

  async createScopedInboxQuestion(input: {
    repo: string;
    sessionId?: string | null;
    broadcastSessionId?: string | null;
    fromUserId: string;
    toUserId: string;
    question: string;
  }): Promise<InboxQuestionRecord> {
    const id = randomId("q");
    const createdAt = new Date().toISOString();
    const sessionId = input.sessionId ?? null;
    const broadcastSessionId = input.broadcastSessionId ?? null;
    const normalizedRepo = sessionId
      ? `session:${sessionId}`
      : normalizeRepoSlug(input.repo);

    await this.db
      .prepare(
        `INSERT INTO inbox_questions (
           id, repo, session_id, broadcast_session_id,
           from_user_id, to_user_id, question, status, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
      )
      .bind(
        id,
        normalizedRepo,
        sessionId,
        broadcastSessionId,
        input.fromUserId,
        input.toUserId,
        input.question,
        createdAt,
      )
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
      sessionId: r.session_id ? String(r.session_id) : null,
      broadcastSessionId: r.broadcast_session_id
        ? String(r.broadcast_session_id)
        : null,
      fromUserId: String(r.from_user_id),
      fromGithubLogin: String(r.from_login),
      toUserId: String(r.to_user_id),
      toGithubLogin: r.broadcast_session_id ? "all" : String(r.to_login),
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
    return this.listScopedInboxQuestionsForUser({ userId });
  }

  async listScopedInboxQuestionsForUser(input: {
    userId: string;
    sessionId?: string | null;
    repo?: string | null;
  }): Promise<InboxQuestionRecord[]> {
    const normRepo = input.repo ? normalizeRepoSlug(input.repo) : null;
    const { results } = await this.db
      .prepare(
        `SELECT q.*,
                uf.github_login AS from_login,
                ut.github_login AS to_login,
                r.answer AS my_reply_answer,
                r.answered_at AS my_reply_at
         FROM inbox_questions q
         JOIN users uf ON uf.id = q.from_user_id
         JOIN users ut ON ut.id = q.to_user_id
         LEFT JOIN inbox_question_replies r
           ON r.question_id = q.id AND r.user_id = ?
         WHERE (
           (q.broadcast_session_id IS NULL AND q.to_user_id = ?)
           OR (
             q.broadcast_session_id IS NOT NULL
             AND q.from_user_id != ?
             AND EXISTS (
               SELECT 1 FROM peer_session_members m
               JOIN peer_sessions s ON s.id = m.session_id
               WHERE m.session_id = q.broadcast_session_id
                 AND m.user_id = ?
                 AND s.status = 'active'
             )
           )
         )
         AND (? IS NULL OR q.session_id = ?)
         AND (? IS NULL OR q.repo = ?)
         ORDER BY
           CASE
             WHEN q.broadcast_session_id IS NOT NULL THEN CASE WHEN r.user_id IS NULL THEN 0 ELSE 1 END
             WHEN q.status = 'pending' THEN 0
             ELSE 1
           END ASC,
           q.created_at DESC
         LIMIT 50`,
      )
      .bind(
        input.userId,
        input.userId,
        input.userId,
        input.userId,
        input.sessionId ?? null,
        input.sessionId ?? null,
        normRepo,
        normRepo,
      )
      .all<Record<string, unknown>>();

    return results.map((r) => {
      const isBroadcast = Boolean(r.broadcast_session_id);
      const effectiveStatus = isBroadcast
        ? r.my_reply_answer
          ? "answered"
          : "pending"
        : r.status === "answered"
          ? "answered"
          : "pending";
      return {
        id: String(r.id),
        repo: String(r.repo),
        sessionId: r.session_id ? String(r.session_id) : null,
        broadcastSessionId: r.broadcast_session_id
          ? String(r.broadcast_session_id)
          : null,
        fromUserId: String(r.from_user_id),
        fromGithubLogin: String(r.from_login),
        toUserId: String(r.to_user_id),
        toGithubLogin: isBroadcast ? "all" : String(r.to_login),
        question: String(r.question),
        status: effectiveStatus,
        answer: r.my_reply_answer
          ? String(r.my_reply_answer)
          : r.answer
            ? String(r.answer)
            : null,
        createdAt: String(r.created_at),
        answeredAt: r.my_reply_at
          ? String(r.my_reply_at)
          : r.answered_at
            ? String(r.answered_at)
            : null,
      };
    });
  }

  async countPendingInboxForUser(input: {
    userId: string;
    activeSessionId?: string | null;
  }): Promise<number> {
    const row = await this.db
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM inbox_questions q
         WHERE (
           (q.broadcast_session_id IS NULL AND q.to_user_id = ? AND q.status = 'pending')
           OR (
             q.broadcast_session_id IS NOT NULL
             AND q.from_user_id != ?
             AND (
               q.broadcast_session_id = ?
               OR EXISTS (
                 SELECT 1 FROM peer_session_members m
                 JOIN peer_sessions s ON s.id = m.session_id
                 WHERE m.session_id = q.broadcast_session_id
                   AND m.user_id = ?
                   AND s.status = 'active'
               )
             )
             AND NOT EXISTS (
               SELECT 1 FROM inbox_question_replies r
               WHERE r.question_id = q.id AND r.user_id = ?
             )
           )
         )`,
      )
      .bind(
        input.userId,
        input.userId,
        input.activeSessionId ?? null,
        input.userId,
        input.userId,
      )
      .first<{ cnt: number }>();
    return Number(row?.cnt ?? 0);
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
      .prepare(
        `SELECT * FROM inbox_questions
         WHERE id = ?
           AND (
             (broadcast_session_id IS NULL AND to_user_id = ?)
             OR (
               broadcast_session_id IS NOT NULL
               AND from_user_id != ?
               AND EXISTS (
                 SELECT 1 FROM peer_session_members m
                 WHERE m.session_id = broadcast_session_id AND m.user_id = ?
               )
             )
           )
         LIMIT 1`,
      )
      .bind(input.questionId, input.toUserId, input.toUserId, input.toUserId)
      .first<Record<string, unknown>>();
    if (!existing) {
      throw new Error(`Inbox question "${input.questionId}" not found.`);
    }

    const now = new Date().toISOString();
    await this.db
      .prepare(
        `UPDATE inbox_questions SET status = 'answered', answer = ?, answered_at = ?
         WHERE id = ?`,
      )
      .bind(input.answer, now, input.questionId)
      .run();

    await this.db
      .prepare(
        `INSERT INTO inbox_question_replies (question_id, user_id, answer, answered_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT (question_id, user_id) DO UPDATE SET
           answer = excluded.answer,
           answered_at = excluded.answered_at`,
      )
      .bind(input.questionId, input.toUserId, input.answer, now)
      .run();

    const memId = randomId("mem");
    const repo = String(existing.repo);
    const sessionId = existing.session_id ? String(existing.session_id) : null;
    const questionText = String(existing.question);

    await this.db
      .prepare(
        `INSERT INTO decision_memories (id, user_id, repo, session_id, question, answer, source_question_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        memId,
        input.toUserId,
        repo,
        sessionId,
        questionText,
        input.answer,
        input.questionId,
        now,
      )
      .run();

    await this.db
      .prepare(
        `INSERT INTO decision_memories_fts (memory_id, session_id, repo, user_id, question, answer)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        memId,
        sessionId ?? "",
        repo,
        input.toUserId,
        questionText,
        input.answer,
      )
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
    const responder = await this.getUserById(input.toUserId);

    return {
      question: {
        id: String(r.id),
        repo: String(r.repo),
        sessionId: r.session_id ? String(r.session_id) : null,
        broadcastSessionId: r.broadcast_session_id
          ? String(r.broadcast_session_id)
          : null,
        fromUserId: String(r.from_user_id),
        fromGithubLogin: String(r.from_login),
        toUserId: String(r.to_user_id),
        toGithubLogin: r.broadcast_session_id ? "all" : String(r.to_login),
        question: String(r.question),
        status: "answered",
        answer: input.answer,
        createdAt: String(r.created_at),
        answeredAt: now,
      },
      memory: {
        id: memId,
        userId: input.toUserId,
        handle: responder?.githubLogin ?? String(r.to_login),
        repo,
        sessionId,
        question: questionText,
        answer: input.answer,
        sourceQuestionId: input.questionId,
        createdAt: now,
      },
    };
  }
}
