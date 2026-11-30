/**
 * Cloudflare SQLite-backed Durable Object (`PeerRoomDO`) for real-time strongly-consistent
 * Server-Side Peer Sessions (6-digit pairing code rooms, checkpoints, live presence, inbox, decisions).
 *
 * Uses standard Web Fetch (`stub.fetch(request)`) and `state.storage.sql` (Cloudflare Workers
 * `new_sqlite_classes`) with an automatic `state.storage` KV fallback for pure-JS test environments
 * so zero `cloudflare:workers` or `node:*` imports are needed in the bundle.
 */

export interface SqlStorageCursorLike {
  toArray(): Array<Record<string, unknown>>;
}

export interface SqlStorageLike {
  exec(query: string, ...bindings: unknown[]): SqlStorageCursorLike;
}

export interface DurableObjectStorageLike {
  sql?: SqlStorageLike;
  get<T = unknown>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<boolean>;
  deleteAll(): Promise<void>;
}

export interface DurableObjectStateLike {
  storage: DurableObjectStorageLike;
  blockConcurrencyWhile?<T>(callback: () => Promise<T>): Promise<T>;
}

export interface DurableObjectIdLike {
  toString(): string;
}

export interface DurableObjectStubLike {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

export interface DurableObjectNamespaceLike {
  idFromName(name: string): DurableObjectIdLike;
  get(id: DurableObjectIdLike): DurableObjectStubLike;
}

export interface PeerRoomMeta {
  sessionId: string;
  code: string;
  name: string;
  createdByUserId: string;
  status: "active" | "closed";
  createdAt: string;
  updatedAt: string;
}

export interface PeerRoomMember {
  userId: string;
  handle: string;
  displayName: string | null;
  role: "owner" | "member";
  joinedAt: string;
  lastSeenAt: string;
}

export interface PeerRoomCheckpoint {
  id: string;
  userId: string;
  handle: string;
  title: string;
  summary: string;
  decisions: string[];
  openQuestions: string[];
  files: string[];
  branch: string;
  createdAt: string;
}

export interface PeerRoomInboxItem {
  id: string;
  fromUserId: string;
  fromHandle: string;
  toUserId: string | null;
  toHandle: string;
  isBroadcast: boolean;
  question: string;
  status: "pending" | "answered";
  answer: string | null;
  createdAt: string;
  answeredAt: string | null;
}

export interface PeerRoomDecision {
  id: string;
  userId: string;
  handle: string;
  question: string;
  answer: string;
  sourceQuestionId: string | null;
  createdAt: string;
}

export interface PeerRoomFullState {
  meta: PeerRoomMeta | null;
  members: PeerRoomMember[];
  checkpoints: PeerRoomCheckpoint[];
  inbox: PeerRoomInboxItem[];
  decisions: PeerRoomDecision[];
}

function parseJsonArray(raw: unknown): string[] {
  if (typeof raw !== "string" || !raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

export class PeerRoomDO {
  private sqlReady = false;

  constructor(
    private readonly state: DurableObjectStateLike,
    _env?: unknown,
  ) {}

  private ensureSqlSchema(): SqlStorageLike | null {
    const sql = this.state.storage.sql;
    if (!sql) return null;
    if (!this.sqlReady) {
      sql
        .exec(
          `CREATE TABLE IF NOT EXISTS room_meta (
             session_id TEXT PRIMARY KEY,
             code TEXT NOT NULL,
             name TEXT NOT NULL,
             created_by_user_id TEXT NOT NULL,
             status TEXT NOT NULL DEFAULT 'active',
             created_at TEXT NOT NULL,
             updated_at TEXT NOT NULL
           )`,
        )
        .toArray();
      sql
        .exec(
          `CREATE TABLE IF NOT EXISTS room_members (
             user_id TEXT PRIMARY KEY,
             handle TEXT NOT NULL,
             display_name TEXT,
             role TEXT NOT NULL DEFAULT 'member',
             joined_at TEXT NOT NULL,
             last_seen_at TEXT NOT NULL
           )`,
        )
        .toArray();
      sql
        .exec(
          `CREATE TABLE IF NOT EXISTS room_checkpoints (
             id TEXT PRIMARY KEY,
             user_id TEXT NOT NULL,
             handle TEXT NOT NULL,
             title TEXT NOT NULL,
             summary TEXT NOT NULL,
             decisions_json TEXT NOT NULL DEFAULT '[]',
             open_questions_json TEXT NOT NULL DEFAULT '[]',
             files_json TEXT NOT NULL DEFAULT '[]',
             branch TEXT NOT NULL DEFAULT 'main',
             created_at TEXT NOT NULL
           )`,
        )
        .toArray();
      sql
        .exec(
          `CREATE TABLE IF NOT EXISTS room_inbox (
             id TEXT PRIMARY KEY,
             from_user_id TEXT NOT NULL,
             from_handle TEXT NOT NULL,
             to_user_id TEXT,
             to_handle TEXT NOT NULL,
             is_broadcast INTEGER NOT NULL DEFAULT 0,
             question TEXT NOT NULL,
             status TEXT NOT NULL DEFAULT 'pending',
             answer TEXT,
             created_at TEXT NOT NULL,
             answered_at TEXT
           )`,
        )
        .toArray();
      sql
        .exec(
          `CREATE TABLE IF NOT EXISTS room_decisions (
             id TEXT PRIMARY KEY,
             user_id TEXT NOT NULL,
             handle TEXT NOT NULL,
             question TEXT NOT NULL,
             answer TEXT NOT NULL,
             source_question_id TEXT,
             created_at TEXT NOT NULL
           )`,
        )
        .toArray();
      this.sqlReady = true;
    }
    return sql;
  }

  private async loadFallbackState(): Promise<PeerRoomFullState> {
    const stored = await this.state.storage.get<PeerRoomFullState>("room_state");
    return (
      stored ?? {
        meta: null,
        members: [],
        checkpoints: [],
        inbox: [],
        decisions: [],
      }
    );
  }

  private async saveFallbackState(next: PeerRoomFullState): Promise<void> {
    await this.state.storage.put("room_state", next);
  }

  private readSqlState(sql: SqlStorageLike): PeerRoomFullState {
    const metaRows = sql.exec(`SELECT * FROM room_meta LIMIT 1`).toArray();
    const m0 = metaRows[0];
    const meta: PeerRoomMeta | null = m0
      ? {
          sessionId: String(m0.session_id),
          code: String(m0.code),
          name: String(m0.name),
          createdByUserId: String(m0.created_by_user_id),
          status: m0.status === "closed" ? "closed" : "active",
          createdAt: String(m0.created_at),
          updatedAt: String(m0.updated_at),
        }
      : null;

    const members: PeerRoomMember[] = sql
      .exec(`SELECT * FROM room_members ORDER BY joined_at ASC`)
      .toArray()
      .map((r) => ({
        userId: String(r.user_id),
        handle: String(r.handle),
        displayName: r.display_name ? String(r.display_name) : null,
        role: r.role === "owner" ? "owner" : "member",
        joinedAt: String(r.joined_at),
        lastSeenAt: String(r.last_seen_at),
      }));

    const checkpoints: PeerRoomCheckpoint[] = sql
      .exec(`SELECT * FROM room_checkpoints ORDER BY created_at DESC, rowid DESC LIMIT 100`)
      .toArray()
      .map((r) => ({
        id: String(r.id),
        userId: String(r.user_id),
        handle: String(r.handle),
        title: String(r.title),
        summary: String(r.summary),
        decisions: parseJsonArray(r.decisions_json),
        openQuestions: parseJsonArray(r.open_questions_json),
        files: parseJsonArray(r.files_json),
        branch: String(r.branch),
        createdAt: String(r.created_at),
      }));

    const inbox: PeerRoomInboxItem[] = sql
      .exec(`SELECT * FROM room_inbox ORDER BY created_at DESC LIMIT 100`)
      .toArray()
      .map((r) => ({
        id: String(r.id),
        fromUserId: String(r.from_user_id),
        fromHandle: String(r.from_handle),
        toUserId: r.to_user_id ? String(r.to_user_id) : null,
        toHandle: String(r.to_handle),
        isBroadcast: Boolean(r.is_broadcast),
        question: String(r.question),
        status: r.status === "answered" ? "answered" : "pending",
        answer: r.answer ? String(r.answer) : null,
        createdAt: String(r.created_at),
        answeredAt: r.answered_at ? String(r.answered_at) : null,
      }));

    const decisions: PeerRoomDecision[] = sql
      .exec(`SELECT * FROM room_decisions ORDER BY created_at DESC LIMIT 100`)
      .toArray()
      .map((r) => ({
        id: String(r.id),
        userId: String(r.user_id),
        handle: String(r.handle),
        question: String(r.question),
        answer: String(r.answer),
        sourceQuestionId: r.source_question_id
          ? String(r.source_question_id)
          : null,
        createdAt: String(r.created_at),
      }));

    return { meta, members, checkpoints, inbox, decisions };
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    const sql = this.ensureSqlSchema();

    if (request.method === "GET" && path === "/state") {
      const full = sql ? this.readSqlState(sql) : await this.loadFallbackState();
      return Response.json(full);
    }

    if (request.method === "POST" && path === "/init") {
      const body = (await request.json()) as {
        sessionId: string;
        code: string;
        name: string;
        creator: {
          userId: string;
          handle: string;
          displayName: string | null;
        };
        now?: string;
      };
      const now = body.now ?? new Date().toISOString();
      if (sql) {
        sql
          .exec(
            `INSERT INTO room_meta (session_id, code, name, created_by_user_id, status, created_at, updated_at)
             VALUES (?, ?, ?, ?, 'active', ?, ?)
             ON CONFLICT (session_id) DO UPDATE SET
               code = excluded.code,
               name = excluded.name,
               status = 'active',
               updated_at = excluded.updated_at`,
            body.sessionId,
            body.code,
            body.name,
            body.creator.userId,
            now,
            now,
          )
          .toArray();
        sql
          .exec(
            `INSERT INTO room_members (user_id, handle, display_name, role, joined_at, last_seen_at)
             VALUES (?, ?, ?, 'owner', ?, ?)
             ON CONFLICT (user_id) DO UPDATE SET
               handle = excluded.handle,
               display_name = excluded.display_name,
               last_seen_at = excluded.last_seen_at`,
            body.creator.userId,
            body.creator.handle,
            body.creator.displayName,
            now,
            now,
          )
          .toArray();
        return Response.json(this.readSqlState(sql));
      }

      const st = await this.loadFallbackState();
      st.meta = {
        sessionId: body.sessionId,
        code: body.code,
        name: body.name,
        createdByUserId: body.creator.userId,
        status: "active",
        createdAt: now,
        updatedAt: now,
      };
      const idx = st.members.findIndex((m) => m.userId === body.creator.userId);
      const member: PeerRoomMember = {
        userId: body.creator.userId,
        handle: body.creator.handle,
        displayName: body.creator.displayName,
        role: "owner",
        joinedAt: idx >= 0 ? st.members[idx]!.joinedAt : now,
        lastSeenAt: now,
      };
      if (idx >= 0) st.members[idx] = member;
      else st.members.push(member);
      await this.saveFallbackState(st);
      return Response.json(st);
    }

    if (request.method === "POST" && path === "/join") {
      const body = (await request.json()) as {
        userId: string;
        handle: string;
        displayName: string | null;
        now?: string;
      };
      const now = body.now ?? new Date().toISOString();
      if (sql) {
        sql
          .exec(
            `INSERT INTO room_members (user_id, handle, display_name, role, joined_at, last_seen_at)
             VALUES (?, ?, ?, 'member', ?, ?)
             ON CONFLICT (user_id) DO UPDATE SET
               handle = excluded.handle,
               display_name = excluded.display_name,
               last_seen_at = excluded.last_seen_at`,
            body.userId,
            body.handle,
            body.displayName,
            now,
            now,
          )
          .toArray();
        sql
          .exec(`UPDATE room_meta SET updated_at = ?`, now)
          .toArray();
        return Response.json(this.readSqlState(sql));
      }

      const st = await this.loadFallbackState();
      const idx = st.members.findIndex((m) => m.userId === body.userId);
      if (idx >= 0) {
        st.members[idx] = {
          ...st.members[idx]!,
          handle: body.handle,
          displayName: body.displayName,
          lastSeenAt: now,
        };
      } else {
        st.members.push({
          userId: body.userId,
          handle: body.handle,
          displayName: body.displayName,
          role: "member",
          joinedAt: now,
          lastSeenAt: now,
        });
      }
      if (st.meta) st.meta.updatedAt = now;
      await this.saveFallbackState(st);
      return Response.json(st);
    }

    if (request.method === "POST" && path === "/heartbeat") {
      const body = (await request.json()) as { userId: string; now?: string };
      const now = body.now ?? new Date().toISOString();
      if (sql) {
        sql
          .exec(
            `UPDATE room_members SET last_seen_at = ? WHERE user_id = ?`,
            now,
            body.userId,
          )
          .toArray();
        return Response.json({ ok: true });
      }
      const st = await this.loadFallbackState();
      const m = st.members.find((x) => x.userId === body.userId);
      if (m) {
        m.lastSeenAt = now;
        await this.saveFallbackState(st);
      }
      return Response.json({ ok: true });
    }

    if (request.method === "POST" && path === "/leave") {
      const body = (await request.json()) as { userId: string };
      if (sql) {
        sql
          .exec(`DELETE FROM room_members WHERE user_id = ?`, body.userId)
          .toArray();
        const remaining = sql
          .exec(`SELECT COUNT(*) AS cnt FROM room_members`)
          .toArray();
        const cnt = Number(remaining[0]?.cnt ?? 0);
        if (cnt === 0) {
          this.sqlReady = false;
          await this.state.storage.deleteAll();
          return Response.json({ ok: true, remainingMembers: 0, destroyed: true });
        }
        return Response.json({ ok: true, remainingMembers: cnt, destroyed: false });
      }

      const st = await this.loadFallbackState();
      st.members = st.members.filter((m) => m.userId !== body.userId);
      if (st.members.length === 0) {
        await this.state.storage.deleteAll();
        return Response.json({ ok: true, remainingMembers: 0, destroyed: true });
      }
      await this.saveFallbackState(st);
      return Response.json({
        ok: true,
        remainingMembers: st.members.length,
        destroyed: false,
      });
    }

    if (request.method === "POST" && path === "/checkpoint") {
      const cp = (await request.json()) as PeerRoomCheckpoint;
      if (sql) {
        sql
          .exec(
            `INSERT INTO room_checkpoints (
               id, user_id, handle, title, summary,
               decisions_json, open_questions_json, files_json, branch, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
            cp.id,
            cp.userId,
            cp.handle,
            cp.title,
            cp.summary,
            JSON.stringify(cp.decisions),
            JSON.stringify(cp.openQuestions),
            JSON.stringify(cp.files),
            cp.branch,
            cp.createdAt,
          )
          .toArray();
        sql
          .exec(
            `UPDATE room_members SET last_seen_at = MAX(last_seen_at, ?) WHERE user_id = ?`,
            cp.createdAt,
            cp.userId,
          )
          .toArray();
        sql
          .exec(`UPDATE room_meta SET updated_at = MAX(updated_at, ?)`, cp.createdAt)
          .toArray();
        return Response.json({ ok: true });
      }

      const st = await this.loadFallbackState();
      if (st.checkpoints.some(existing => existing.id === cp.id)) return Response.json({ ok: true });
      st.checkpoints.unshift(cp);
      st.checkpoints.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      if (st.checkpoints.length > 100) st.checkpoints.length = 100;
      const m = st.members.find((x) => x.userId === cp.userId);
      if (m && m.lastSeenAt < cp.createdAt) m.lastSeenAt = cp.createdAt;
      if (st.meta && st.meta.updatedAt < cp.createdAt) st.meta.updatedAt = cp.createdAt;
      await this.saveFallbackState(st);
      return Response.json({ ok: true });
    }

    if (request.method === "POST" && path === "/inbox/create") {
      const item = (await request.json()) as PeerRoomInboxItem;
      if (sql) {
        sql
          .exec(
            `INSERT INTO room_inbox (
               id, from_user_id, from_handle, to_user_id, to_handle,
               is_broadcast, question, status, answer, created_at, answered_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', NULL, ?, NULL)`,
            item.id,
            item.fromUserId,
            item.fromHandle,
            item.toUserId,
            item.toHandle,
            item.isBroadcast ? 1 : 0,
            item.question,
            item.createdAt,
          )
          .toArray();
        return Response.json({ ok: true });
      }

      const st = await this.loadFallbackState();
      st.inbox.unshift(item);
      await this.saveFallbackState(st);
      return Response.json({ ok: true });
    }

    if (request.method === "POST" && path === "/inbox/reply") {
      const body = (await request.json()) as {
        questionId: string;
        decision: PeerRoomDecision;
        answeredAt: string;
      };
      if (sql) {
        sql
          .exec(
            `UPDATE room_inbox SET status = 'answered', answer = ?, answered_at = ? WHERE id = ?`,
            body.decision.answer,
            body.answeredAt,
            body.questionId,
          )
          .toArray();
        sql
          .exec(
            `INSERT INTO room_decisions (
               id, user_id, handle, question, answer, source_question_id, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
            body.decision.id,
            body.decision.userId,
            body.decision.handle,
            body.decision.question,
            body.decision.answer,
            body.decision.sourceQuestionId,
            body.decision.createdAt,
          )
          .toArray();
        return Response.json({ ok: true });
      }

      const st = await this.loadFallbackState();
      const q = st.inbox.find((x) => x.id === body.questionId);
      if (q) {
        q.status = "answered";
        q.answer = body.decision.answer;
        q.answeredAt = body.answeredAt;
      }
      st.decisions.unshift(body.decision);
      await this.saveFallbackState(st);
      return Response.json({ ok: true });
    }

    if (request.method === "POST" && path === "/destroy") {
      this.sqlReady = false;
      await this.state.storage.deleteAll();
      return Response.json({ ok: true, destroyed: true });
    }

    return Response.json({ error: "Not found" }, { status: 404 });
  }
}

class InMemoryDoStorage implements DurableObjectStorageLike {
  private map = new Map<string, unknown>();

  async get<T = unknown>(key: string): Promise<T | undefined> {
    const val = this.map.get(key);
    return val === undefined ? undefined : (structuredClone(val) as T);
  }

  async put(key: string, value: unknown): Promise<void> {
    this.map.set(key, structuredClone(value));
  }

  async delete(key: string): Promise<boolean> {
    return this.map.delete(key);
  }

  async deleteAll(): Promise<void> {
    this.map.clear();
  }
}

export class LocalPeerRoomNamespace implements DurableObjectNamespaceLike {
  private stubs = new Map<string, DurableObjectStubLike>();

  idFromName(name: string): DurableObjectIdLike {
    return { toString: () => `do_${name}` };
  }

  get(id: DurableObjectIdLike): DurableObjectStubLike {
    const key = id.toString();
    const existing = this.stubs.get(key);
    if (existing) return existing;
    const room = new PeerRoomDO({ storage: new InMemoryDoStorage() });
    let idle = Promise.resolve();
    const stub: DurableObjectStubLike = {
      fetch(input, init) {
        const req = input instanceof Request ? input : new Request(String(input), init);
        // Local KV state uses read/modify/write. Deliver requests in order
        // for this room so concurrent projections cannot overwrite each other.
        const response = idle.then(() => room.fetch(req));
        idle = response.then(() => {}, () => {});
        return response;
      },
    };
    this.stubs.set(key, stub);
    return stub;
  }
}

export class PeerRoomClient {
  constructor(
    private readonly namespace: DurableObjectNamespaceLike,
    private readonly sessionId: string,
  ) {}

  private get stub(): DurableObjectStubLike {
    return this.namespace.get(this.namespace.idFromName(this.sessionId));
  }

  async init(input: {
    sessionId: string;
    code: string;
    name: string;
    creator: { userId: string; handle: string; displayName: string | null };
    now?: string;
  }): Promise<PeerRoomFullState> {
    const res = await this.stub.fetch("https://peer-room.internal/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    return (await res.json()) as PeerRoomFullState;
  }

  async join(input: {
    userId: string;
    handle: string;
    displayName: string | null;
    now?: string;
  }): Promise<PeerRoomFullState> {
    const res = await this.stub.fetch("https://peer-room.internal/join", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    return (await res.json()) as PeerRoomFullState;
  }

  async heartbeat(userId: string, now?: string): Promise<void> {
    await this.stub.fetch("https://peer-room.internal/heartbeat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId, now }),
    });
  }

  async leave(userId: string): Promise<{
    remainingMembers: number;
    destroyed: boolean;
  }> {
    const res = await this.stub.fetch("https://peer-room.internal/leave", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId }),
    });
    return (await res.json()) as { remainingMembers: number; destroyed: boolean };
  }

  async addCheckpoint(cp: PeerRoomCheckpoint): Promise<void> {
    const res = await this.stub.fetch("https://peer-room.internal/checkpoint", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(cp),
    });
    if (!res.ok) throw new Error("Checkpoint projection failed: HTTP " + res.status);
  }

  async addInboxItem(item: PeerRoomInboxItem): Promise<void> {
    await this.stub.fetch("https://peer-room.internal/inbox/create", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(item),
    });
  }

  async recordInboxReply(input: {
    questionId: string;
    decision: PeerRoomDecision;
    answeredAt: string;
  }): Promise<void> {
    await this.stub.fetch("https://peer-room.internal/inbox/reply", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
  }

  async getState(): Promise<PeerRoomFullState> {
    const res = await this.stub.fetch("https://peer-room.internal/state");
    return (await res.json()) as PeerRoomFullState;
  }

  async destroy(): Promise<void> {
    await this.stub.fetch("https://peer-room.internal/destroy", {
      method: "POST",
    });
  }
}
