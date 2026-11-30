import fs from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { createAskpeerApp } from "../src/app.js";
import {
  bytesToBase64Url,
  computePkceS256Challenge,
  normalizePairingCode,
} from "../src/lib/crypto.js";
import {
  PeerRoomClient,
  PeerRoomDO,
  type DurableObjectIdLike,
  type DurableObjectNamespaceLike,
  type DurableObjectStorageLike,
  type DurableObjectStubLike,
  type SqlStorageLike,
} from "../src/lib/peer-room-do.js";
import { redactServerText } from "../src/lib/redact.js";
import {
  D1SqliteStorageAdapter,
  InMemoryStorageAdapter,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
} from "../src/lib/storage.js";

const joinParts = (sep: string, ...parts: string[]) => parts.join(sep);

function createSqliteD1Mock(sqlite: DatabaseSync, onRoundTrip: () => void | Promise<void> = () => {}): D1DatabaseLike {
  let inBatch = false;
  return {
    async batch(statements: D1PreparedStatementLike[]) {
      await onRoundTrip();
      sqlite.exec("BEGIN");
      inBatch = true;
      try {
        for (const statement of statements) await statement.run();
        sqlite.exec("COMMIT");
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      } finally {
        inBatch = false;
      }
    },
    prepare(query: string): D1PreparedStatementLike {
      let bound: unknown[] = [];
      const stmtObj: D1PreparedStatementLike = {
        bind(...values: unknown[]) {
          bound = values;
          return stmtObj;
        },
        async first<T>() {
          if (!inBatch) await onRoundTrip();
          const s = sqlite.prepare(query);
          const row = s.get(
            ...(bound as Array<string | number | null>),
          ) as T | undefined;
          return row ?? null;
        },
        async all<T>() {
          if (!inBatch) await onRoundTrip();
          const s = sqlite.prepare(query);
          const results = s.all(
            ...(bound as Array<string | number | null>),
          ) as T[];
          return { results };
        },
        async run() {
          if (!inBatch) await onRoundTrip();
          const s = sqlite.prepare(query);
          return s.run(...(bound as Array<string | number | null>));
        },
      };
      return stmtObj;
    },
  };
}

/**
 * Wraps real `node:sqlite` (`DatabaseSync`) instances as Cloudflare SQLite Durable Objects
 * (`state.storage.sql`) so `PeerRoomDO`'s SQLite engine is tested end-to-end!
 */
function createSqliteDurableObjectNamespace(onRequest: (path: string, phase: "before" | "after") => void | Promise<void> = () => {}): {
  namespace: DurableObjectNamespaceLike;
  inspectRoomTableCount: (sessionId: string) => number;
  closeAll: () => void;
} {
  const dbs = new Map<string, DatabaseSync>();
  const instances = new Map<string, PeerRoomDO>();

  const getOrCreateDb = (key: string): DatabaseSync => {
    let db = dbs.get(key);
    if (!db) {
      db = new DatabaseSync(":memory:");
      dbs.set(key, db);
    }
    return db;
  };

  const namespace: DurableObjectNamespaceLike = {
    idFromName(name: string): DurableObjectIdLike {
      return { toString: () => `do_${name}` };
    },
    get(id: DurableObjectIdLike): DurableObjectStubLike {
      const key = id.toString();
      let instance = instances.get(key);
      if (!instance) {
        const sql: SqlStorageLike = {
          exec(query: string, ...bindings: unknown[]) {
            const db = getOrCreateDb(key);
            const stmt = db.prepare(query);
            const trimmed = query.trim().toUpperCase();
            if (trimmed.startsWith("SELECT") || trimmed.includes("RETURNING")) {
              const rows = stmt.all(
                ...(bindings as Array<string | number | null>),
              ) as Array<Record<string, unknown>>;
              return { toArray: () => rows };
            }
            stmt.run(...(bindings as Array<string | number | null>));
            return { toArray: () => [] };
          },
        };

        const storage: DurableObjectStorageLike = {
          sql,
          async get() {
            return undefined;
          },
          async put() {},
          async delete() {
            return false;
          },
          async deleteAll() {
            const existing = dbs.get(key);
            if (existing) {
              existing.close();
              dbs.set(key, new DatabaseSync(":memory:"));
            }
          },
        };

        const bindings = { fixture: true };
        instance = new PeerRoomDO({ storage }, bindings);
        expect(Object.values(instance)).not.toContain(bindings);
        instances.set(key, instance);
      }

      return {
        async fetch(input: RequestInfo | URL, init?: RequestInit) {
          const req =
            input instanceof Request ? input : new Request(String(input), init);
          const path = new URL(req.url).pathname;
          await onRequest(path, "before");
          const response = await instance!.fetch(req);
          await onRequest(path, "after");
          return response;
        },
      };
    },
  };

  return {
    namespace,
    inspectRoomTableCount(sessionId: string) {
      const db = dbs.get(`do_${sessionId}`);
      if (!db) return 0;
      const row = db
        .prepare(
          "SELECT COUNT(*) AS cnt FROM sqlite_master WHERE type = 'table' AND name LIKE 'room_%'",
        )
        .get() as { cnt: number };
      return row.cnt;
    },
    closeAll() {
      for (const db of dbs.values()) {
        db.close();
      }
      dbs.clear();
    },
  };
}

function generatePkceVerifier(): string {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

function extractCookiesFromHeaders(headers: Headers): string {
  const getSetCookie = (
    headers as unknown as { getSetCookie?: () => string[] }
  ).getSetCookie;
  const rawList =
    typeof getSetCookie === "function"
      ? getSetCookie.call(headers)
      : [headers.get("set-cookie") ?? ""].filter(Boolean);
  return rawList
    .map((c) => c.split(";")[0]?.trim())
    .filter(Boolean)
    .join("; ");
}

function extractCsrfFromHtml(html: string): string {
  const m = html.match(/name="csrf_token"\s+value="([^"]+)"/);
  return m?.[1] ?? "";
}

describe("askpeer v0.2 — Pure Remote MCP (OAuth 2.1 + Mcp-Session-Id + PeerRoomDO + D1)", () => {
  it("serves OAuth 2.1 discovery metadata on both protected-resource paths, enforces CORS, challenges /mcp, and validates DCR redirect_uris", async () => {
    const app = createAskpeerApp();

    // 1. OPTIONS preflight & GET on both RFC 9728 paths + RFC 8414 server metadata
    for (const p of [
      "/.well-known/oauth-protected-resource",
      "/.well-known/oauth-protected-resource/mcp",
      "/.well-known/oauth-authorization-server",
    ]) {
      const optRes = await app.request(`https://askpeer.dev${p}`, {
        method: "OPTIONS",
      });
      expect(optRes.status).toBe(204);
      expect(optRes.headers.get("access-control-allow-origin")).toBe("*");
    }

    const prRoot = await app.request(
      "https://askpeer.dev/.well-known/oauth-protected-resource",
    );
    expect(prRoot.status).toBe(200);
    expect(await prRoot.json()).toEqual({
      resource: "https://askpeer.dev/mcp",
      authorization_servers: ["https://askpeer.dev"],
      bearer_methods_supported: ["header"],
      scopes_supported: ["mcp:tools"],
      resource_documentation: "https://askpeer.dev/llms.txt",
    });

    // Dynamic origin detection works on custom/local origins too
    const prMcpLocal = await app.request(
      "http://127.0.0.1:8787/.well-known/oauth-protected-resource/mcp",
    );
    expect(prMcpLocal.status).toBe(200);
    expect((await prMcpLocal.json()) as Record<string, unknown>).toMatchObject({
      resource: "http://127.0.0.1:8787/mcp",
      authorization_servers: ["http://127.0.0.1:8787"],
    });

    const asMeta = await app.request(
      "https://askpeer.dev/.well-known/oauth-authorization-server",
    );
    expect(asMeta.status).toBe(200);
    expect(await asMeta.json()).toEqual({
      issuer: "https://askpeer.dev",
      authorization_endpoint: "https://askpeer.dev/oauth/authorize",
      token_endpoint: "https://askpeer.dev/oauth/token",
      registration_endpoint: "https://askpeer.dev/oauth/register",
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      token_endpoint_auth_methods_supported: [
        "none",
        "client_secret_post",
        "client_secret_basic",
      ],
      code_challenge_methods_supported: ["S256"],
      scopes_supported: ["mcp:tools"],
    });

    // 2. Unauthenticated POST, GET, DELETE /mcp all return 401 with RFC 9728 WWW-Authenticate
    for (const method of ["POST", "GET", "DELETE"] as const) {
      const unauth = await app.request("https://askpeer.dev/mcp", { method });
      expect(unauth.status).toBe(401);
      expect(unauth.headers.get("www-authenticate")).toBe(
        'Bearer resource_metadata="https://askpeer.dev/.well-known/oauth-protected-resource"',
      );
      expect(unauth.headers.get("access-control-expose-headers")).toContain(
        "WWW-Authenticate",
      );
      expect(unauth.headers.get("access-control-expose-headers")).toContain(
        "Mcp-Session-Id",
      );
    }

    // 3. DCR allows localhost, 127.0.0.1, [::1], https://, and native schemes (cursor://, claude://, vscode://, orca://)
    const validDcr = await app.request("https://askpeer.dev/oauth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "Orca + Claude + Cursor Suite",
        redirect_uris: [
          "http://localhost:54321/callback",
          "http://127.0.0.1:3333/oauth/cb",
          "http://[::1]:8910/cb",
          "https://claude.ai/api/mcp/auth_callback",
          "cursor://anysphere.cursor-mcp/oauth/callback",
          "claude://oauth/callback",
          "vscode://mcp/callback",
          "orca://mcp/oauth",
        ],
      }),
    });
    expect(validDcr.status).toBe(201);
    const dcrJson = (await validDcr.json()) as Record<string, unknown>;
    expect(String(dcrJson.client_id)).toMatch(/^apc_/);
    expect(dcrJson.token_endpoint_auth_method).toBe("none");
    expect(typeof dcrJson.client_id_issued_at).toBe("number");

    // 4. DCR strictly rejects dangerous & non-loopback HTTP redirect_uris
    for (const badUri of [
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "http://evil.example.com/callback",
      "https://example.com/callback#frag",
    ]) {
      const badRes = await app.request("https://askpeer.dev/oauth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_name: "Bad Client",
          redirect_uris: [badUri],
        }),
      });
      expect(badRes.status, `Expected ${badUri} to be rejected`).toBe(400);
    }
  });

  it("enforces OAuth 2.1 PKCE S256, CSRF, single-use auth codes, token refresh rotation, signed browser cookies, handle anti-hijack, Recovery Key, and GitHub verification", async () => {
    const fakeGho = joinParts("_", "gho", "verifiedGithubUserToken12345");
    const app = createAskpeerApp({
      githubFetch: async (input, init) => {
        const url = String(input);
        const auth =
          (init?.headers as Record<string, string> | undefined)
            ?.Authorization ?? "";
        if (url === "https://api.github.com/user" && auth === `Bearer ${fakeGho}`) {
          return Response.json({
            id: 777,
            login: "octodev",
            name: "Octo Dev",
            avatar_url: null,
          });
        }
        return Response.json({ message: "Unauthorized" }, { status: 401 });
      },
    });

    const regRes = await app.request("https://askpeer.dev/oauth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "Claude Code",
        redirect_uris: ["http://127.0.0.1:41234/callback"],
      }),
    });
    const { client_id: clientId } = (await regRes.json()) as {
      client_id: string;
    };
    const redirectUri = "http://127.0.0.1:41234/callback";

    // 1. Rejects plain PKCE or mismatched redirect_uri
    const plainRes = await app.request(
      `https://askpeer.dev/oauth/authorize?client_id=${clientId}&redirect_uri=${encodeURIComponent(redirectUri)}&response_type=code&code_challenge=plainchallenge123456789012345678901234567890123&code_challenge_method=plain`,
    );
    expect(plainRes.status).toBe(400);

    // 2. Claim @alice via Quick Handle
    const verifier1 = generatePkceVerifier();
    const challenge1 = await computePkceS256Challenge(verifier1);
    const authUrl1 = `https://askpeer.dev/oauth/authorize?client_id=${clientId}&redirect_uri=${encodeURIComponent(redirectUri)}&response_type=code&code_challenge=${challenge1}&code_challenge_method=S256&state=xyz123`;

    const getAuth1 = await app.request(authUrl1);
    expect(getAuth1.status).toBe(200);
    const html1 = await getAuth1.text();
    const csrf1 = extractCsrfFromHtml(html1);
    const csrfCookie1 = extractCookiesFromHeaders(getAuth1.headers);

    // Missing CSRF is rejected with 403
    const badCsrfPost = await app.request("https://askpeer.dev/oauth/authorize", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        mode: "handle",
        handle: "@alice",
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: "code",
        code_challenge: challenge1,
        code_challenge_method: "S256",
        csrf_token: "forged",
      }).toString(),
    });
    expect(badCsrfPost.status).toBe(403);

    // Valid Quick Handle authorization for @alice
    const postAuth1 = await app.request("https://askpeer.dev/oauth/authorize", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Cookie: csrfCookie1,
      },
      body: new URLSearchParams({
        mode: "handle",
        handle: "@Alice",
        display_name: "Alice Architect",
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: "code",
        code_challenge: challenge1,
        code_challenge_method: "S256",
        state: "xyz123",
        csrf_token: csrf1,
      }).toString(),
    });
    expect(postAuth1.status).toBe(302);
    const aliceRecoveryKey = postAuth1.headers.get("x-askpeer-recovery-key") ?? "";
    expect(aliceRecoveryKey).toMatch(/^ap_rec_/);
    const rawSetCookie = postAuth1.headers.get("set-cookie") ?? "";
    expect(rawSetCookie).toContain("HttpOnly");
    expect(rawSetCookie).toContain("SameSite=Lax");
    expect(rawSetCookie).toContain("Secure");
    const aliceSessionCookie = extractCookiesFromHeaders(postAuth1.headers);

    const loc1 = new URL(postAuth1.headers.get("location")!);
    expect(loc1.searchParams.get("state")).toBe("xyz123");
    const code1 = loc1.searchParams.get("code")!;
    expect(code1).toMatch(/^apc_/);

    // 3. Anti-Hijack: unauthenticated browser attempting to claim @alice WITHOUT cookie/recovery key MUST fail (403)!
    const getHijack = await app.request(authUrl1);
    const hijackCsrf = extractCsrfFromHtml(await getHijack.text());
    const hijackCookie = extractCookiesFromHeaders(getHijack.headers);

    const hijackPost = await app.request("https://askpeer.dev/oauth/authorize", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Cookie: hijackCookie,
      },
      body: new URLSearchParams({
        mode: "handle",
        handle: "alice",
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: "code",
        code_challenge: challenge1,
        code_challenge_method: "S256",
        csrf_token: hijackCsrf,
      }).toString(),
    });
    expect(hijackPost.status).toBe(403);
    const hijackHtml = await hijackPost.text();
    expect(hijackHtml).toContain("already claimed");

    // 4. Returning browser with @alice's signed cookie gets 1-click "Authorize as @alice"
    const verifier2 = generatePkceVerifier();
    const challenge2 = await computePkceS256Challenge(verifier2);
    const authUrl2 = `https://askpeer.dev/oauth/authorize?client_id=${clientId}&redirect_uri=${encodeURIComponent(redirectUri)}&response_type=code&code_challenge=${challenge2}&code_challenge_method=S256`;
    const getReturning = await app.request(authUrl2, {
      headers: { Cookie: aliceSessionCookie },
    });
    expect(getReturning.status).toBe(200);
    const returningHtml = await getReturning.text();
    expect(returningHtml).toContain("Authorize as @alice");
    expect(returningHtml).toContain("Switch account");
    const returningCsrf = extractCsrfFromHtml(returningHtml);
    const returningCookies = `${aliceSessionCookie}; ${extractCookiesFromHeaders(getReturning.headers)}`;

    const postOneClick = await app.request(
      "https://askpeer.dev/oauth/authorize",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Cookie: returningCookies,
        },
        body: new URLSearchParams({
          mode: "session",
          client_id: clientId,
          redirect_uri: redirectUri,
          response_type: "code",
          code_challenge: challenge2,
          code_challenge_method: "S256",
          csrf_token: returningCsrf,
        }).toString(),
      },
    );
    expect(postOneClick.status).toBe(302);

    // 5. Recovery Key allows @alice to sign in from a second browser without cookie
    const getSecondBrowser = await app.request(authUrl2);
    const sbCsrf = extractCsrfFromHtml(await getSecondBrowser.text());
    const sbCookie = extractCookiesFromHeaders(getSecondBrowser.headers);
    const postRecovery = await app.request(
      "https://askpeer.dev/oauth/authorize",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Cookie: sbCookie,
        },
        body: new URLSearchParams({
          mode: "handle",
          handle: "@alice",
          recovery_key: aliceRecoveryKey,
          client_id: clientId,
          redirect_uri: redirectUri,
          response_type: "code",
          code_challenge: challenge2,
          code_challenge_method: "S256",
          csrf_token: sbCsrf,
        }).toString(),
      },
    );
    expect(postRecovery.status).toBe(302);

    // 6. Token exchange: wrong verifier fails; valid verifier succeeds; single-use replay fails!
    const badVerifierRes = await app.request(
      "https://askpeer.dev/oauth/token",
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          client_id: clientId,
          code: new URL(postOneClick.headers.get("location")!).searchParams.get("code")!,
          redirect_uri: redirectUri,
          code_verifier: generatePkceVerifier(),
        }).toString(),
      },
    );
    expect(badVerifierRes.status).toBe(400);

    const tokRes = await app.request("https://askpeer.dev/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: clientId,
        code: code1,
        redirect_uri: redirectUri,
        code_verifier: verifier1,
      }).toString(),
    });
    expect(tokRes.status).toBe(200);
    expect(tokRes.headers.get("cache-control")).toContain("no-store");
    const tokJson = (await tokRes.json()) as {
      access_token: string;
      refresh_token: string;
      token_type: string;
      expires_in: number;
      scope: string;
    };
    expect(tokJson.token_type).toBe("Bearer");
    expect(tokJson.access_token).toMatch(/^apo_at_/);
    expect(tokJson.refresh_token).toMatch(/^apo_rt_/);
    expect(tokJson.scope).toBe("mcp:tools");

    // Replay of single-use code1 MUST fail!
    const replayCodeRes = await app.request("https://askpeer.dev/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: clientId,
        code: code1,
        redirect_uri: redirectUri,
        code_verifier: verifier1,
      }).toString(),
    });
    expect(replayCodeRes.status).toBe(400);

    // 7. Refresh token rotation works and invalidates old refresh token
    const refreshRes = await app.request("https://askpeer.dev/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: clientId,
        refresh_token: tokJson.refresh_token,
      }).toString(),
    });
    expect(refreshRes.status).toBe(200);
    const refreshed = (await refreshRes.json()) as {
      access_token: string;
      refresh_token: string;
    };
    expect(refreshed.access_token).not.toBe(tokJson.access_token);
    expect(refreshed.refresh_token).not.toBe(tokJson.refresh_token);

    const replayRefresh = await app.request("https://askpeer.dev/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: clientId,
        refresh_token: tokJson.refresh_token,
      }).toString(),
    });
    expect(replayRefresh.status).toBe(400);

    // 8. Mode 2: GitHub token verification on /oauth/authorize
    const verifierGh = generatePkceVerifier();
    const challengeGh = await computePkceS256Challenge(verifierGh);
    const getGhPage = await app.request(
      `https://askpeer.dev/oauth/authorize?client_id=${clientId}&redirect_uri=${encodeURIComponent(redirectUri)}&response_type=code&code_challenge=${challengeGh}&code_challenge_method=S256`,
    );
    const ghCsrf = extractCsrfFromHtml(await getGhPage.text());
    const ghCookie = extractCookiesFromHeaders(getGhPage.headers);
    const postGh = await app.request("https://askpeer.dev/oauth/authorize", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Cookie: ghCookie,
      },
      body: new URLSearchParams({
        mode: "github",
        github_token: fakeGho,
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: "code",
        code_challenge: challengeGh,
        code_challenge_method: "S256",
        csrf_token: ghCsrf,
      }).toString(),
    });
    expect(postGh.status).toBe(302);
  });

  it("upgrades v0.1 D1 schema with zero data loss and runs full Zero-CLI PeerRoomDO + D1 pairing, secret scrubbing, 2-peer auto-ask, @all, inbox notice, and Mcp-Session-Id lifecycle", async () => {
    const sqlite = new DatabaseSync(":memory:");
    let d1Trips = 0;
    let doTrips = 0;
    const profiling = process.env.ASKPEER_PROFILE_STORAGE === "1";
    let simulateRtt = false;
    let failCheckpoint: "before" | "after" | undefined;
    const doHarness = createSqliteDurableObjectNamespace(async (path, phase) => {
      if (phase === "before") {
        doTrips++;
        if (simulateRtt) await sleep(10);
      }
      if (path === "/checkpoint" && phase === failCheckpoint) {
        failCheckpoint = undefined;
        throw Error("Synthetic projection transport failure");
      }
    });

    try {
      // 1. Seed legacy v0.1 D1 schema + existing v0.1 rows BEFORE running 0002 migration!
      const v01Schema = `
        CREATE TABLE users (
          id TEXT PRIMARY KEY,
          github_id INTEGER UNIQUE NOT NULL,
          github_login TEXT UNIQUE NOT NULL COLLATE NOCASE,
          display_name TEXT,
          avatar_url TEXT,
          encrypted_github_token TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE api_tokens (
          token_hash TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          created_at TEXT NOT NULL,
          last_used_at TEXT
        );
        CREATE TABLE repo_access_cache (
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          repo TEXT NOT NULL,
          allowed INTEGER NOT NULL,
          expires_at TEXT NOT NULL,
          PRIMARY KEY (user_id, repo)
        );
        CREATE TABLE peer_snapshots (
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
        CREATE VIRTUAL TABLE peer_snapshots_fts USING fts5(
          user_id UNINDEXED,
          repo UNINDEXED,
          latest_title,
          touched_files_text,
          sessions_text
        );
        CREATE TABLE decision_memories (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          repo TEXT NOT NULL,
          question TEXT NOT NULL,
          answer TEXT NOT NULL,
          source_question_id TEXT,
          created_at TEXT NOT NULL
        );
        CREATE TABLE inbox_questions (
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
      `;
      for (const stmt of v01Schema
        .split(";")
        .map((s) => s.trim())
        .filter(Boolean)) {
        sqlite.exec(`${stmt};`);
      }

      // Apply v0.2 migration SQL
      const migrationPath = path.resolve(
        __dirname,
        "../db/migrations/0002_v0_2_oauth_and_rooms.sql",
      );
      sqlite.exec(fs.readFileSync(migrationPath, "utf8"));
      sqlite.exec(fs.readFileSync(path.resolve(__dirname, "../db/migrations/0003_refresh_family.sql"), "utf8"));

      const d1Mock = createSqliteD1Mock(sqlite, async () => {
        d1Trips++;
        if (simulateRtt) await sleep(10);
      });
      const fakeV01Gho = joinParts("_", "gho", "legacyV01Token999");
      const app = createAskpeerApp({
        peerRoomNamespace: doHarness.namespace,
        githubFetch: async (input) => {
          const url = String(input);
          if (url === "https://api.github.com/user") {
            return Response.json({
              id: 101,
              login: "legacydev",
              name: "Legacy Dev",
              avatar_url: null,
            });
          }
          if (url === "https://api.github.com/repos/acme/v01-repo") {
            return Response.json({
              private: true,
              permissions: { pull: true, push: true },
            });
          }
          return Response.json({ message: "Not Found" }, { status: 404 });
        },
      });

      const workerEnv = {
        DB: d1Mock,
        PEER_ROOM: doHarness.namespace,
        ASKPEER_BASE_URL: "https://askpeer.dev",
      };

      const ready = () => app.fetch(new Request("http://localhost/readyz"), workerEnv);
      const trigger = sqlite.prepare("SELECT sql FROM sqlite_master WHERE name='oauth_refresh_predecessor'").get()!;
      sqlite.exec("DROP TRIGGER oauth_refresh_predecessor");
      expect((await ready()).status).toBe(503);
      const blockedRefresh = await app.fetch(new Request("http://localhost/oauth/token", { method: "POST",
        body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: "fixture" }) }), workerEnv);
      expect(blockedRefresh.status).toBe(503);
      expect(await blockedRefresh.json()).toMatchObject({ error: "temporarily_unavailable" });
      expect((await app.fetch(new Request("http://localhost/mcp"), workerEnv)).status).toBe(503);
      sqlite.exec("CREATE TRIGGER oauth_refresh_predecessor AFTER UPDATE ON oauth_tokens BEGIN SELECT 1; END");
      expect((await ready()).status).toBe(503);
      sqlite.exec("DROP TRIGGER oauth_refresh_predecessor");
      sqlite.exec(String(trigger.sql));
      expect((await ready()).status).toBe(200);
      // SQLite permits installing the expected trigger on a table lacking the column.
      sqlite.exec("DROP TRIGGER oauth_refresh_predecessor; DROP INDEX idx_oauth_tokens_family_live; ALTER TABLE oauth_tokens DROP COLUMN family_id");
      sqlite.exec(String(trigger.sql));
      expect((await ready()).status).toBe(503);
      sqlite.exec("DROP TRIGGER oauth_refresh_predecessor");
      sqlite.exec(fs.readFileSync(path.resolve(__dirname, "../db/migrations/0003_refresh_family.sql"), "utf8"));

      // Verify v0.1 CLI token login & sync work 100% on migrated D1
      const v01Auth = await app.fetch(
        new Request("https://askpeer.dev/api/v1/auth/github", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ githubToken: fakeV01Gho }),
        }),
        workerEnv,
      );
      expect(v01Auth.status).toBe(200);
      const { token: v01ApToken } = (await v01Auth.json()) as { token: string };
      expect(v01ApToken).toMatch(/^ap_/);

      // Helper to register & authorize a Zero-CLI OAuth 2.1 user
      const regRes = await app.fetch(
        new Request("https://askpeer.dev/oauth/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            client_name: "E2E Agent Harness",
            redirect_uris: ["http://localhost:9876/cb"],
          }),
        }),
        workerEnv,
      );
      const { client_id: clientId } = (await regRes.json()) as {
        client_id: string;
      };

      async function registerQuickUser(handle: string): Promise<{
        accessToken: string;
        mcpSessionId: string;
      }> {
        const verifier = generatePkceVerifier();
        const challenge = await computePkceS256Challenge(verifier);
        const redirectUri = "http://localhost:9876/cb";
        const getPage = await app.fetch(
          new Request(
            `https://askpeer.dev/oauth/authorize?client_id=${clientId}&redirect_uri=${encodeURIComponent(redirectUri)}&response_type=code&code_challenge=${challenge}&code_challenge_method=S256`,
          ),
          workerEnv,
        );
        const csrf = extractCsrfFromHtml(await getPage.text());
        const cookie = extractCookiesFromHeaders(getPage.headers);

        const postRes = await app.fetch(
          new Request("https://askpeer.dev/oauth/authorize", {
            method: "POST",
            headers: {
              "Content-Type": "application/x-www-form-urlencoded",
              Cookie: cookie,
            },
            body: new URLSearchParams({
              mode: "handle",
              handle,
              client_id: clientId,
              redirect_uri: redirectUri,
              response_type: "code",
              code_challenge: challenge,
              code_challenge_method: "S256",
              csrf_token: csrf,
            }).toString(),
          }),
          workerEnv,
        );
        expect(postRes.status).toBe(302);
        const code = new URL(postRes.headers.get("location")!).searchParams.get(
          "code",
        )!;

        const tokRes = await app.fetch(
          new Request("https://askpeer.dev/oauth/token", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              grant_type: "authorization_code",
              client_id: clientId,
              code,
              redirect_uri: redirectUri,
              code_verifier: verifier,
            }).toString(),
          }),
          workerEnv,
        );
        const { access_token: accessToken } = (await tokRes.json()) as {
          access_token: string;
        };

        // Initialize MCP session -> get Mcp-Session-Id + proactive instructions
        const initRes = await app.fetch(
          new Request("https://askpeer.dev/mcp", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${accessToken}`,
            },
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              method: "initialize",
              params: {
                protocolVersion: "2025-03-26",
                clientInfo: { name: "vitest-agent", version: "1.0.0" },
              },
            }),
          }),
          workerEnv,
        );
        expect(initRes.status).toBe(200);
        const mcpSessionId = initRes.headers.get("mcp-session-id") ?? "";
        expect(mcpSessionId).toMatch(/^mcp_/);
        const initJson = (await initRes.json()) as {
          result: { instructions: string };
        };
        expect(initJson.result.instructions).toContain("session");
        expect(initJson.result.instructions).toContain("share");
        expect(initJson.result.instructions).toContain(
          "[Notice: You have N pending peer question(s) in askpeer inbox]",
        );

        return { accessToken, mcpSessionId };
      }

      async function mcpToolCall(
        user: { accessToken: string; mcpSessionId?: string },
        name: string,
        args: Record<string, unknown>,
      ) {
        const headers: Record<string, string> = {
          "Content-Type": "application/json",
          Authorization: `Bearer ${user.accessToken}`,
        };
        if (user.mcpSessionId) {
          headers["Mcp-Session-Id"] = user.mcpSessionId;
        }
        d1Trips = 0;
        doTrips = 0;
        const res = await app.fetch(
          new Request("https://askpeer.dev/mcp", {
            method: "POST",
            headers,
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: Date.now(),
              method: "tools/call",
              params: { name, arguments: args },
            }),
          }),
          workerEnv,
        );
        expect(res.status).toBe(200);
        const json = (await res.json()) as {
          result: {
            content: Array<{ text: string }>;
            structuredContent?: Record<string, unknown>;
            _meta?: { pending_inbox_count: number };
            isError?: boolean;
          };
        };
        if (profiling) {
          console.log(name, args.action ?? "", { d1Trips, doTrips });
        }
        return {
          text: json.result.content[0]?.text ?? "",
          structured: json.result.structuredContent ?? {},
          meta: json.result._meta,
          isError: json.result.isError ?? false,
        };
      }

      const alice = await registerQuickUser("@alice-test");
      const bob = await registerQuickUser("@bob-test");
      const charlie = await registerQuickUser("@charlie-test");

      // 2. Before creating/joining a room, peers() returns a friendly guide
      const noRoomPeers = await mcpToolCall(alice, "peers", {});
      expect(noRoomPeers.text).toContain('session(action: "create"');

      // 3. Alice creates a Room -> receives 6-digit code NNN-NNN
      const created = await mcpToolCall(alice, "session", {
        action: "create",
        name: "Auth & Rate-Limit Sync",
      });
      const roomCode = String(created.structured.code);
      const sessionId = String(created.structured.session_id);
      expect(roomCode).toMatch(/^\d{3}-\d{3}$/);
      expect(created.structured.join_url).toBe(
        `https://askpeer.dev/join/${roomCode}`,
      );
      expect(doHarness.inspectRoomTableCount(sessionId)).toBe(5);

      // Calling ask() while alone in the room returns 6-digit invite code + join URL
      const aloneAsk = await mcpToolCall(alice, "ask", {
        question: "Anyone here yet?",
      });
      expect(aloneAsk.structured.connected).toBe(false);
      expect(aloneAsk.text).toContain(roomCode);
      expect(aloneAsk.text).toContain(`https://askpeer.dev/join/${roomCode}`);

      // Fail the last D1 write of a room checkpoint after its primary and
      // search rows have been staged. A failed share must leave neither row.
      sqlite.exec(`CREATE TRIGGER fail_checkpoint BEFORE UPDATE OF updated_at ON peer_sessions
        BEGIN SELECT RAISE(ABORT, 'fixture checkpoint write failure'); END`);
      const failed = await mcpToolCall(alice, "share", { title: "interrupted", summary: "fixture" });
      expect(failed.isError).toBe(true);
      sqlite.exec("DROP TRIGGER fail_checkpoint");
      for (const table of ["peer_checkpoints", "peer_checkpoints_fts"]) {
        expect(sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE title = ?`).get("interrupted")).toEqual({ n: 0 });
      }

      // 4. Alice calls share() with architectural decisions AND synthetic secrets -> verify server scrubbing + /join/:code privacy!
      const fakeOpenAi = joinParts(
        "-",
        "sk",
        "proj",
        "SecretOpenAiKeyShouldBeScrubbed987654",
      );
      const fakeAwsSecret = joinParts(
        "",
        "AWS_SECRET_ACCESS_KEY=",
        "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
      );
      const fakeDbUrl =
        "postgres://dbadmin:UltraSecretPass99@db.internal:5432/core";

      const shared = await mcpToolCall(alice, "share", {
        title: "PASETO v4 + Tenant Rate Limits",
        branch: "feat/paseto-v4",
        summary: `Switched session tokens to PASETO v4 public EdDSA tokens and set tenant rate limit to 750 req/min. Local debug had ${fakeOpenAi} and ${fakeDbUrl} and ${fakeAwsSecret}.`,
        decisions: [
          "Use PASETO v4.public Ed25519 tokens instead of HS256 JWTs",
          "Set per-tenant API rate limit to 750 requests per minute",
        ],
        open_questions: ["Whether free-tier tenants get webhook replay"],
        files: ["src/auth/paseto.ts", "src/middleware/ratelimit.ts"],
      });
      expect(shared.structured.ok).toBe(true);
      expect(String(shared.structured.summary)).toContain("[REDACTED]");
      expect(String(shared.structured.summary)).not.toContain(
        "SecretOpenAiKeyShouldBeScrubbed987654",
      );
      expect(String(shared.structured.summary)).not.toContain(
        "UltraSecretPass99",
      );

      // Verify /join/:code returns 200 HTML with room name, NEVER leaking private checkpoint text!
      const compactCode = roomCode.replace("-", "");
      const spacedCode = roomCode.replace("-", " ");
      expect(normalizePairingCode(compactCode)).toBe(roomCode);
      expect(normalizePairingCode(spacedCode)).toBe(roomCode);

      const joinHtmlRes = await app.fetch(
        new Request(`https://askpeer.dev/join/${compactCode}`),
        workerEnv,
      );
      expect(joinHtmlRes.status).toBe(200);
      const joinHtml = await joinHtmlRes.text();
      expect(joinHtml).toContain("Auth &amp; Rate-Limit Sync");
      expect(joinHtml).toContain(`Join askpeer session ${roomCode}`);
      expect(joinHtml).not.toContain("PASETO");
      expect(joinHtml).not.toContain("750");

      const join404 = await app.fetch(
        new Request("https://askpeer.dev/join/000-000"),
        workerEnv,
      );
      expect(join404.status).toBe(404);

      // 5. Bob joins using unhyphenated 6-digit code -> peers() with NO args shows @alice-test online + scrubbed checkpoint
      const bobJoin = await mcpToolCall(bob, "session", {
        action: "join",
        code: compactCode,
      });
      expect(bobJoin.structured.session_id).toBe(sessionId);

      const bobPeers = await mcpToolCall(bob, "peers", {});
      expect(bobPeers.text).toContain("@alice-test");
      expect(bobPeers.text).toContain("[online]");
      expect(bobPeers.text).toContain("PASETO v4");
      expect(bobPeers.text).not.toContain(
        "SecretOpenAiKeyShouldBeScrubbed987654",
      );

      // 6. Bob calls ask(question) with `to`, `session_id`, and `repo` ALL omitted -> 2-peer auto-target answers from @alice-test!
      const bobGrounded = await mcpToolCall(bob, "ask", {
        question: "What token format and per-tenant rate limit did we choose?",
      });
      expect(bobGrounded.structured.needs_human).toBe(false);
      expect(bobGrounded.structured.to).toBe("alice-test");
      expect(bobGrounded.text).toContain("PASETO v4");
      expect(bobGrounded.text).toContain("750");
      expect(bobGrounded.text).toContain("feat/paseto-v4");

      // 7. Bob asks an undecided question -> needs_human: true -> queues inbox question
      const bobUndecided = await mcpToolCall(bob, "ask", {
        question:
          "Should EU enterprise customers get dedicated regional KMS keys?",
      });
      expect(bobUndecided.structured.needs_human).toBe(true);
      const qid = String(bobUndecided.structured.question_id);
      expect(qid).toMatch(/^q_/);

      // 8. Alice's next tool response (`session status` & `peers`) injects `[Notice: You have 1 pending peer question(s) in askpeer inbox]`!
      const aliceStatus = await mcpToolCall(alice, "session", {
        action: "status",
      });
      expect(aliceStatus.text).toContain(
        "[Notice: You have 1 pending peer question(s) in askpeer inbox]",
      );
      expect(aliceStatus.structured.pending_inbox_count).toBe(1);
      expect(aliceStatus.meta?.pending_inbox_count).toBe(1);

      // 9. Alice lists inbox & replies (using `id` alias + secret scrubbing on reply!) -> notice clears -> Bob re-asks and gets Decision Memory answer!
      const aliceInbox = await mcpToolCall(alice, "inbox", { action: "list" });
      expect(aliceInbox.text).toContain(qid);

      const fakeReplyStripe = joinParts(
        "_",
        "sk",
        "live",
        "99SecretStripeKeyInReply12345",
      );
      const aliceReply = await mcpToolCall(alice, "inbox", {
        action: "reply",
        id: qid,
        answer: `Yes — provision per-tenant AWS KMS keys in eu-central-1 (test ${fakeReplyStripe}).`,
      });
      expect(aliceReply.structured.ok).toBe(true);
      expect(String(aliceReply.structured.answer)).toContain("[REDACTED]");
      expect(String(aliceReply.structured.answer)).not.toContain(
        "99SecretStripeKeyInReply12345",
      );
      expect(aliceReply.structured.pending_inbox_count).toBe(0);
      expect(aliceReply.text).not.toContain("[Notice:");

      const bobReAsk = await mcpToolCall(bob, "ask", {
        question:
          "Should EU enterprise customers get dedicated regional KMS keys?",
      });
      expect(bobReAsk.structured.needs_human).toBe(false);
      expect(bobReAsk.text).toContain("eu-central-1");

      // 10. 3rd peer Charlie joins -> multi-peer `ask` (omitting `to` in 3-member room) attributes citations per @handle
      await mcpToolCall(charlie, "session", { action: "join", code: roomCode });
      await mcpToolCall(bob, "share", {
        title: "Webhook Retry Worker",
        branch: "feat/webhook-backoff",
        summary:
          "Implemented exponential backoff with 5 max attempts in src/webhooks/retry.ts",
        decisions: ["Cap webhook retries at 5 attempts with jitter"],
        files: ["src/webhooks/retry.ts"],
      });

      const charlieMultiAsk = await mcpToolCall(charlie, "ask", {
        question: "How many attempts do webhook retries make?",
      });
      expect(charlieMultiAsk.structured.needs_human).toBe(false);
      expect(charlieMultiAsk.structured.to).toBe("@all");
      expect(charlieMultiAsk.text).toContain("@bob-test");
      expect(charlieMultiAsk.text).toContain("5");

      const roomClient = new PeerRoomClient(doHarness.namespace, sessionId);
      for (const phase of ["before", "after"] as const) {
        const title = "Projection interruption " + phase;
        const share = { title, summary: "fixture" };
        failCheckpoint = phase;
        expect((await mcpToolCall(alice, "share", share)).isError).toBe(true);
        const retry = await mcpToolCall(alice, "share", share);
        expect(retry.isError).toBe(false);
        for (const table of ["peer_checkpoints", "peer_checkpoints_fts"]) {
          expect(sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE title = ?`).get(title)).toEqual({ n: 1 });
        }
        const projection = (await roomClient.getState()).checkpoints.filter(cp => cp.title === title);
        expect(projection.map(cp => cp.id)).toEqual([retry.structured.checkpoint_id]);
      }

      const normalized = await mcpToolCall(alice, "share", { title: "Canonical", summary: "APP_SECRET=sample-one" });
      const same = await mcpToolCall(alice, "share", { summary: "APP_SECRET=sample-two", title: "Canonical" });
      expect(normalized.isError).toBe(false);
      expect(same.structured.checkpoint_id).toBe(normalized.structured.checkpoint_id);
      const different = await mcpToolCall(alice, "share", { title: "Canonical", summary: "Public note" });
      expect(different.structured.checkpoint_id).not.toBe(normalized.structured.checkpoint_id);
      const again = await mcpToolCall(alice, "share", { title: "Canonical", summary: "APP_SECRET=sample-three" });
      expect(again.structured.checkpoint_id).not.toBe(normalized.structured.checkpoint_id);
      expect((await roomClient.getState()).checkpoints[0]?.id).toBe(again.structured.checkpoint_id);
      const explicit = { idempotency_key: "independent", title: "Canonical", summary: "Public note" };
      const original = await mcpToolCall(alice, "share", explicit);
      expect(original.structured.checkpoint_id).not.toBe(different.structured.checkpoint_id);
      expect((await mcpToolCall(alice, "share", { ...explicit, files: ["different"] })).isError).toBe(true);

      // A prepare-only fixture can persist the primary row before failing.
      // A retry must retain that row's payload and repair its projection.
      const batchForReplay = d1Mock.batch;
      delete d1Mock.batch;
      const operation = { title: "Prepare-only replay", summary: "original", idempotency_key: "portable" };
      sqlite.exec(`CREATE TRIGGER stop_portable BEFORE UPDATE OF updated_at ON peer_sessions
        BEGIN SELECT RAISE(ABORT, 'fixture interruption'); END`);
      expect((await mcpToolCall(alice, "share", operation)).isError).toBe(true);
      sqlite.exec("DROP TRIGGER stop_portable");
      const firstReplay = await mcpToolCall(alice, "share", { ...operation, summary: "changed" });
      expect(firstReplay.isError).toBe(true);
      expect(firstReplay.text).toMatch(/different.*payload/i);
      const recovered = await mcpToolCall(alice, "share", operation);
      expect(recovered.structured.summary).toBe("original");
      expect((await mcpToolCall(alice, "share", operation)).structured.checkpoint_id).toBe(recovered.structured.checkpoint_id);
      for (const table of ["peer_checkpoints", "peer_checkpoints_fts"]) {
        expect(sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE title = ?`).get(operation.title)).toEqual({ n: 1 });
      }
      d1Mock.batch = batchForReplay;
      expect((await mcpToolCall(bob, "share", operation)).structured.checkpoint_id).not.toBe(recovered.structured.checkpoint_id);

      if (profiling) {
        const batch = d1Mock.batch;
        simulateRtt = true;
        const samples = { sequential: [] as number[], batch: [] as number[] };
        for (let i = 0; i < 6; i++) {
          const modes = ["sequential", "batch"] as const;
          for (const mode of i % 2 ? [...modes].reverse() : modes) {
            d1Mock.batch = mode === "batch" ? batch : undefined;
            const start = performance.now();
            const result = await mcpToolCall(alice, "share", { title: "Timing", summary: "fixture" });
            const elapsed = performance.now() - start;
            expect(result.isError).toBe(false);
            if (i > 0) samples[mode].push(Math.round(elapsed));
          }
        }
        simulateRtt = false;
        d1Mock.batch = batch;
        console.log("Share wall ms with 10 ms per binding call", samples);

        const roomClient = new PeerRoomClient(doHarness.namespace, sessionId);
        for (const phase of ["before", "after"] as const) {
          const title = "Projection interruption " + phase;
          failCheckpoint = phase;
          for (const attempt of ["first", "retry"]) {
            const response = await mcpToolCall(alice, "share", { title, summary: "fixture" });
            const primary = sqlite.prepare("SELECT COUNT(*) AS n FROM peer_checkpoints WHERE title = ?").get(title);
            const projection = (await roomClient.getState()).checkpoints.filter(cp => cp.title === title);
            console.log("Projection", { phase, attempt, error: response.isError, primary: primary?.n, projected: projection.length });
          }
        }


      }

      // The refresh adapter also has two dependent writes. Interrupt only
      // the synthetic successor insert, then observe the state on retry.
      const db = new D1SqliteStorageAdapter(d1Mock);
      const member = (await db.listPeerSessionMembers(sessionId))[0]!;
      const expiry = "2100-01-01T00:00:00.000Z";
      await db.createOAuthTokenPair({
        accessTokenHash: "fixture-access-1", refreshTokenHash: "fixture-refresh-1",
        clientId, userId: member.userId, scope: "mcp:tools", resource: null,
        accessExpiresAt: expiry, refreshExpiresAt: expiry,
      });
      const rotation = {
        oldRefreshTokenHash: "fixture-refresh-1", newAccessTokenHash: "fixture-access-2",
        newRefreshTokenHash: "fixture-refresh-2", accessExpiresAt: expiry, refreshExpiresAt: expiry,
      };
      // Interrupt the trigger *after* the successor update, proving that
      // both the replacement and its predecessor marker roll back together.
      sqlite.exec(`CREATE TRIGGER fail_tombstone BEFORE INSERT ON oauth_tokens WHEN NEW.revoked = 1
        BEGIN SELECT RAISE(ABORT, 'synthetic write failure'); END`);
      sqlite.exec("DROP TRIGGER oauth_refresh_predecessor");
      await expect(db.rotateOAuthRefreshToken(rotation)).rejects.toThrow("schema unavailable");
      sqlite.exec(String(trigger.sql));
      await expect(db.rotateOAuthRefreshToken(rotation)).rejects.toThrow(/synthetic write failure/);
      expect(sqlite.prepare("SELECT revoked FROM oauth_tokens WHERE access_token_hash = ?").get("fixture-access-1")).toEqual({ revoked: 0 });
      expect(sqlite.prepare("SELECT revoked FROM oauth_tokens WHERE access_token_hash = ?").get("fixture-access-2")).toBeUndefined();
      sqlite.exec("DROP TRIGGER fail_tombstone");
      expect(await db.rotateOAuthRefreshToken({ ...rotation, clientId: "another-fixture-client" })).toBeNull();
      const competing = { ...rotation, newAccessTokenHash: "fixture-access-3", newRefreshTokenHash: "fixture-refresh-3" };
      const winners = (await Promise.all([db.rotateOAuthRefreshToken(rotation), db.rotateOAuthRefreshToken(competing)])).filter(Boolean);
      expect(winners).toHaveLength(1);
      expect(winners[0]?.userId).toBe(member.userId);
      expect(await db.getUserByAccessTokenHash("fixture-access-1")).toBeNull();
      expect(await db.getUserByAccessTokenHash(winners[0]!.accessTokenHash)).toBeNull();
      expect(await db.rotateOAuthRefreshToken(rotation)).toBeNull();

      for (const adapter of [db, new InMemoryStorageAdapter()]) {
        const owner = await adapter.upsertUser({ githubId: 239, githubLogin: "rotation-fixture",
          displayName: null, avatarUrl: null, encryptedGithubToken: "" });
        for (const id of ["alpha", "other"]) {
          await adapter.createOAuthTokenPair({ accessTokenHash: id, refreshTokenHash: id + "-refresh",
            clientId, userId: owner.id, scope: "mcp:tools", resource: null, accessExpiresAt: expiry, refreshExpiresAt: expiry });
        }
        const rotate = (old: string, next: string, client = clientId) => adapter.rotateOAuthRefreshToken({
          oldRefreshTokenHash: old + "-refresh", newAccessTokenHash: next, newRefreshTokenHash: next + "-refresh",
          accessExpiresAt: expiry, refreshExpiresAt: expiry, clientId: client,
        });
        await adapter.createOAuthTokenPair({ accessTokenHash: "expired-refresh-access", refreshTokenHash: "expired-refresh",
          clientId, userId: owner.id, scope: "mcp:tools", resource: null,
          accessExpiresAt: expiry, refreshExpiresAt: "2000-01-01T00:00:00.000Z" });
        expect(await rotate("expired", "unused")).toBeNull();
        expect((await adapter.getUserByAccessTokenHash("expired-refresh-access"))?.id).toBe(owner.id);
        expect(await rotate("alpha", "beta")).toBeTruthy();
        expect(await rotate("beta", "gamma")).toBeTruthy();
        expect(await rotate("alpha", "unused", "another-client")).toBeNull();
        expect((await adapter.getUserByAccessTokenHash("gamma"))?.id).toBe(owner.id);
        expect(await rotate("alpha", "unused")).toBeNull();
        expect(await adapter.getUserByAccessTokenHash("gamma")).toBeNull();
        expect(await rotate("gamma", "unused")).toBeNull();
        expect((await adapter.getUserByAccessTokenHash("other"))?.id).toBe(owner.id);
      }

      // 11. Session list + leave + PeerRoomDO destroy when empty + DELETE /mcp session termination
      const listSessions = await mcpToolCall(alice, "session", {
        action: "list",
      });
      expect(listSessions.text).toContain("[ACTIVE]");
      expect(listSessions.text).toContain(roomCode);

      await mcpToolCall(alice, "session", { action: "leave" });
      await mcpToolCall(bob, "session", { action: "leave" });
      const lastLeave = await mcpToolCall(charlie, "session", {
        action: "leave",
      });
      expect(lastLeave.structured.remaining_members).toBe(0);
      expect(doHarness.inspectRoomTableCount(sessionId)).toBe(0);

      // Close Alice's Mcp-Session-Id via DELETE /mcp
      const delRes = await app.fetch(
        new Request("https://askpeer.dev/mcp", {
          method: "DELETE",
          headers: {
            Authorization: `Bearer ${alice.accessToken}`,
            "Mcp-Session-Id": alice.mcpSessionId,
          },
        }),
        workerEnv,
      );
      expect(delRes.status).toBe(204);

      // Using the terminated Mcp-Session-Id returns 404, while stateless omission still works!
      const closedCall = await app.fetch(
        new Request("https://askpeer.dev/mcp", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${alice.accessToken}`,
            "Mcp-Session-Id": alice.mcpSessionId,
          },
          body: JSON.stringify({ jsonrpc: "2.0", id: 99, method: "ping" }),
        }),
        workerEnv,
      );
      expect(closedCall.status).toBe(404);

      const statelessCall = await app.fetch(
        new Request("https://askpeer.dev/mcp", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${alice.accessToken}`,
          },
          body: JSON.stringify({ jsonrpc: "2.0", id: 100, method: "ping" }),
        }),
        workerEnv,
      );
      expect(statelessCall.status).toBe(200);
    } finally {
      doHarness.closeAll();
      sqlite.close();
    }
  });

  it("scrubs inline .env secrets, OAuth/recovery tokens, PEM keys, JWTs, and provider keys in redactServerText", () => {
    const fakeRec = joinParts("_", "ap", "rec", "AbCdEfGhIjKlMnOpQrStUv1234");
    const fakeOauthAt = joinParts(
      "_",
      "apo",
      "at",
      "ZyXwVuTsRqPoNmLkJiHgFe9876",
    );
    const sample = `Inline DATABASE_SECRET=myRawDbSecret999 and recovery ${fakeRec} and access ${fakeOauthAt}`;
    const out = redactServerText(sample);
    expect(out).toContain("DATABASE_SECRET=[REDACTED]");
    expect(out).not.toContain("myRawDbSecret999");
    expect(out).not.toContain("AbCdEfGhIjKlMnOpQrStUv1234");
    expect(out).not.toContain("ZyXwVuTsRqPoNmLkJiHgFe9876");
  });

  it("supports client_secret_basic confidential OAuth clients, @all broadcast inbox notices, and multiple active room fallback on leave", async () => {
    const app = createAskpeerApp();

    // 1. Register a confidential client with client_secret_basic
    const regRes = await app.request("https://askpeer.dev/oauth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "Confidential Enterprise MCP",
        redirect_uris: ["https://client.example.com/oauth/callback"],
        token_endpoint_auth_method: "client_secret_basic",
      }),
    });
    expect(regRes.status).toBe(201);
    const regJson = (await regRes.json()) as {
      client_id: string;
      client_secret: string;
    };
    expect(regJson.client_secret).toMatch(/^aps_/);

    async function quickToken(handle: string): Promise<string> {
      const verifier = generatePkceVerifier();
      const challenge = await computePkceS256Challenge(verifier);
      const redirectUri = "https://client.example.com/oauth/callback";
      const g = await app.request(
        `https://askpeer.dev/oauth/authorize?client_id=${regJson.client_id}&redirect_uri=${encodeURIComponent(redirectUri)}&response_type=code&code_challenge=${challenge}&code_challenge_method=S256`,
      );
      const csrf = extractCsrfFromHtml(await g.text());
      const cookie = extractCookiesFromHeaders(g.headers);
      const p = await app.request("https://askpeer.dev/oauth/authorize", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Cookie: cookie,
        },
        body: new URLSearchParams({
          mode: "handle",
          handle,
          client_id: regJson.client_id,
          redirect_uri: redirectUri,
          response_type: "code",
          code_challenge: challenge,
          code_challenge_method: "S256",
          csrf_token: csrf,
        }).toString(),
      });
      const code = new URL(p.headers.get("location")!).searchParams.get("code")!;

      // Missing client_secret must fail with 401
      const noSec = await app.request("https://askpeer.dev/oauth/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          client_id: regJson.client_id,
          code,
          redirect_uri: redirectUri,
          code_verifier: verifier,
        }).toString(),
      });
      expect(noSec.status).toBe(401);

      const basic = btoa(`${regJson.client_id}:${regJson.client_secret}`);
      const tokRes = await app.request("https://askpeer.dev/oauth/token", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Authorization: `Basic ${basic}`,
        },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          redirect_uri: redirectUri,
          code_verifier: verifier,
        }).toString(),
      });
      expect(tokRes.status).toBe(200);
      return ((await tokRes.json()) as { access_token: string }).access_token;
    }

    const t1 = await quickToken("@peer-one");
    const t2 = await quickToken("@peer-two");
    const t3 = await quickToken("@peer-three");

    async function callTool(
      tok: string,
      name: string,
      args: Record<string, unknown>,
    ) {
      const r = await app.request("https://askpeer.dev/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tok}`,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name, arguments: args },
        }),
      });
      const j = (await r.json()) as {
        result: {
          content: Array<{ text: string }>;
          structuredContent: Record<string, unknown>;
        };
      };
      return {
        text: j.result.content[0]?.text ?? "",
        structured: j.result.structuredContent,
      };
    }

    // Create two rooms for @peer-one to verify active session fallback on leave
    const rA = await callTool(t1, "session", {
      action: "create",
      name: "Room A",
    });
    const rB = await callTool(t1, "session", {
      action: "create",
      name: "Room B",
    });
    const codeB = String(rB.structured.code);

    await callTool(t2, "session", { action: "join", code: codeB });
    await callTool(t3, "session", { action: "join", code: codeB });

    // Broadcast @all undecided question in 3-member Room B
    const bcast = await callTool(t1, "ask", {
      to: "@all",
      question: "What SLA uptime target are we committing to for Q4?",
    });
    expect(bcast.structured.needs_human).toBe(true);
    const bcastQid = String(bcast.structured.question_id);

    // Both @peer-two and @peer-three see `[Notice: You have 1 pending peer question(s) in askpeer inbox]`
    const p2Status = await callTool(t2, "session", { action: "status" });
    const p3Status = await callTool(t3, "session", { action: "status" });
    expect(p2Status.text).toContain(
      "[Notice: You have 1 pending peer question(s) in askpeer inbox]",
    );
    expect(p3Status.text).toContain(
      "[Notice: You have 1 pending peer question(s) in askpeer inbox]",
    );

    // @peer-two replies -> @peer-two's pending count drops to 0, and @peer-one's re-ask resolves immediately!
    const p2Reply = await callTool(t2, "inbox", {
      action: "reply",
      question_id: bcastQid,
      answer: "99.95% monthly SLA for Q4 enterprise tier.",
    });
    expect(p2Reply.structured.pending_inbox_count).toBe(0);

    const reAskAll = await callTool(t1, "ask", {
      to: "@all",
      question: "What SLA uptime target are we committing to for Q4?",
    });
    expect(reAskAll.structured.needs_human).toBe(false);
    expect(reAskAll.text).toContain("99.95%");

    // When @peer-one leaves Room B, active session automatically falls back to Room A!
    const leaveB = await callTool(t1, "session", { action: "leave" });
    expect(leaveB.structured.active_session_id).toBe(rA.structured.session_id);
  });
});
