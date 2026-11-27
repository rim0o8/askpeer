import { Hono } from "hono";
import { z } from "zod";
import {
  authenticateRequest,
  DEFAULT_CANONICAL_BASE_URL,
  exchangeGithubTokenForApiToken,
  resolveRequestOrigin,
  validateRepoSlug,
  verifyRepoAccess,
  type KvNamespaceLike,
} from "./lib/github.js";
import {
  GeminiFlashFetchProvider,
  LocalGroundedTwinProvider,
  type LlmProvider,
} from "./lib/llm.js";
import {
  handleMcpRpcMessage,
  type JsonRpcRequest,
  type JsonRpcResponse,
} from "./lib/mcp.js";
import { redactServerDeep } from "./lib/redact.js";
import {
  D1SqliteStorageAdapter,
  InMemoryStorageAdapter,
  type D1DatabaseLike,
  type StorageAdapter,
} from "./lib/storage.js";
import { ICON_SVG, renderLandingHtml } from "./routes/landing.js";
import { renderInstallSh } from "./routes/install-sh.js";
import { renderLlmsTxt } from "./routes/llms-txt.js";

export interface AskpeerBindings {
  DB?: D1DatabaseLike;
  KV?: KvNamespaceLike;
  ASKPEER_ENCRYPTION_KEY?: string;
  ASKPEER_BASE_URL?: string;
  GEMINI_API_KEY?: string;
  GOOGLE_GENERATIVE_AI_API_KEY?: string;
  ASKPEER_GEMINI_MODEL?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_REPO_URL?: string;
  NODE_ENV?: string;
}

export interface CreateAskpeerAppOptions {
  storage?: StorageAdapter;
  kv?: KvNamespaceLike;
  llm?: LlmProvider;
  githubFetch?: typeof fetch;
  envOverrides?: Partial<AskpeerBindings>;
}

const AuthBodySchema = z.object({
  githubToken: z.string().min(1, "githubToken is required"),
});

const DevicePollSchema = z.object({
  deviceCode: z.string().min(1, "deviceCode is required"),
});

const SyncSchema = z.object({
  repo: z.string().min(3),
  branch: z.string().min(1).max(200),
  latestTitle: z.string().min(1).max(300),
  touchedFiles: z.array(z.string().max(400)).max(100).default([]),
  gitStatus: z
    .array(
      z.object({
        status: z.string().max(10),
        path: z.string().max(400),
      }),
    )
    .max(200)
    .default([]),
  recentCommits: z
    .array(
      z.object({
        sha: z.string().max(64),
        subject: z.string().max(400),
      }),
    )
    .max(30)
    .default([]),
  sessions: z
    .array(
      z.object({
        sessionId: z.string().max(200),
        harness: z.string().max(40),
        timestamp: z.string().max(80),
        branch: z.string().max(200).optional(),
        title: z.string().max(300),
        activeGoal: z.string().max(600),
        decisions: z.array(z.string().max(400)).max(20).default([]),
        approachesRejected: z.array(z.string().max(400)).max(20).default([]),
        touchedFiles: z.array(z.string().max(400)).max(60).default([]),
        excerpts: z
          .array(
            z.object({
              role: z.enum(["user", "assistant"]),
              text: z.string().max(1200),
              timestamp: z.string().max(80).optional(),
            }),
          )
          .max(12)
          .default([]),
      }),
    )
    .max(20)
    .default([]),
});

const MCP_CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers":
    "Authorization, Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version",
};

function readProcessEnv(): Partial<AskpeerBindings> {
  if (typeof globalThis.process !== "undefined" && globalThis.process?.env) {
    return globalThis.process.env as unknown as Partial<AskpeerBindings>;
  }
  return {};
}

export function createAskpeerApp(options?: CreateAskpeerAppOptions) {
  const defaultMemoryStore = options?.storage ?? new InMemoryStorageAdapter();
  const defaultLocalLlm = new LocalGroundedTwinProvider();
  const app = new Hono<{ Bindings: AskpeerBindings }>();

  function resolveEnv(cEnv?: AskpeerBindings): AskpeerBindings {
    return {
      ...readProcessEnv(),
      ...(cEnv ?? {}),
      ...(options?.envOverrides ?? {}),
    };
  }

  function resolveStorage(env: AskpeerBindings): StorageAdapter {
    if (options?.storage) return options.storage;
    if (env.DB) return new D1SqliteStorageAdapter(env.DB);
    return defaultMemoryStore;
  }

  function resolveKv(env: AskpeerBindings): KvNamespaceLike | undefined {
    return options?.kv ?? env.KV;
  }

  function resolveLlm(env: AskpeerBindings): LlmProvider {
    if (options?.llm) return options.llm;
    const geminiKey =
      env.GEMINI_API_KEY?.trim() ||
      env.GOOGLE_GENERATIVE_AI_API_KEY?.trim();
    if (geminiKey) {
      return new GeminiFlashFetchProvider({
        apiKey: geminiKey,
        model: env.ASKPEER_GEMINI_MODEL?.trim() || "gemini-3.8-flash",
      });
    }
    return defaultLocalLlm;
  }

  // Health check for Cloud Run / Cloudflare Workers probes
  app.get("/healthz", (c) => c.json({ ok: true, service: "askpeer", version: "0.1.0" }));

  // SVG favicon
  app.get("/icon.svg", () => {
    return new Response(ICON_SVG, {
      status: 200,
      headers: {
        "Content-Type": "image/svg+xml; charset=utf-8",
        "Cache-Control": "public, max-age=86400",
      },
    });
  });

  // English Landing Page (GET /)
  app.get("/", (c) => {
    const env = resolveEnv(c.env);
    const liveOrigin = resolveRequestOrigin(c.req.raw);
    const canonicalBaseUrl =
      env.ASKPEER_BASE_URL?.trim().replace(/\/+$/, "") ||
      DEFAULT_CANONICAL_BASE_URL;
    const githubUrl =
      env.GITHUB_REPO_URL?.trim() || "https://github.com/rim0o8/askpeer";

    const html = renderLandingHtml({
      canonicalBaseUrl,
      liveBaseUrl: liveOrigin,
      githubUrl,
    });

    return new Response(html, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
      },
    });
  });

  // Agent-executable setup guide (GET /llms.txt)
  app.get("/llms.txt", (c) => {
    const env = resolveEnv(c.env);
    const baseUrl = resolveRequestOrigin(c.req.raw, env.ASKPEER_BASE_URL);
    return new Response(renderLlmsTxt(baseUrl), {
      status: 200,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "public, max-age=60",
      },
    });
  });

  // One-line POSIX shell installer (GET /install.sh)
  app.get("/install.sh", (c) => {
    const env = resolveEnv(c.env);
    const baseUrl = resolveRequestOrigin(c.req.raw, env.ASKPEER_BASE_URL);
    const githubUrl =
      env.GITHUB_REPO_URL?.trim() || "https://github.com/rim0o8/askpeer";
    return new Response(renderInstallSh(baseUrl, githubUrl), {
      status: 200,
      headers: {
        "Content-Type": "text/x-shellscript; charset=utf-8",
        "Cache-Control": "public, max-age=300",
      },
    });
  });

  // Zero-friction GitHub token auth (POST /api/v1/auth/github)
  app.post("/api/v1/auth/github", async (c) => {
    const env = resolveEnv(c.env);
    const storage = resolveStorage(env);

    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON body." }, 400);
    }

    const parsed = AuthBodySchema.safeParse(raw);
    if (!parsed.success) {
      return c.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid request body." },
        400,
      );
    }

    try {
      const { token, user } = await exchangeGithubTokenForApiToken({
        githubToken: parsed.data.githubToken,
        storage,
        encryptionKey: env.ASKPEER_ENCRYPTION_KEY,
        requireExplicitKey: env.NODE_ENV === "production",
        fetchImpl: options?.githubFetch,
      });

      return c.json({
        token,
        user: {
          githubId: user.githubId,
          githubLogin: user.githubLogin,
          displayName: user.displayName,
          avatarUrl: user.avatarUrl,
        },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Authentication failed.";
      const status = message.includes("Invalid GitHub token") ? 401 : 500;
      return c.json({ error: message }, status);
    }
  });

  // GitHub OAuth Device Flow Start (POST /api/v1/auth/device/start)
  app.post("/api/v1/auth/device/start", async (c) => {
    const env = resolveEnv(c.env);
    const clientId = env.GITHUB_CLIENT_ID?.trim();
    if (!clientId) {
      return c.json(
        {
          configured: false,
          error:
            "GitHub OAuth Device Flow is not yet configured on this server (GITHUB_CLIENT_ID unset). Run `gh auth login` locally and re-run `askpeer init`, or configure GITHUB_CLIENT_ID.",
        },
        501,
      );
    }

    const ghFetch: typeof fetch = options?.githubFetch
      ? (...args) => options.githubFetch!(...args)
      : (...args) => globalThis.fetch(...args);
    const res = await ghFetch("https://github.com/login/device/code", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "User-Agent": "askpeer/0.1.0",
      },
      body: JSON.stringify({
        client_id: clientId,
        scope: "repo read:user",
      }),
    });

    if (!res.ok) {
      return c.json(
        {
          configured: false,
          error: `GitHub Device Flow request failed (HTTP ${res.status}).`,
        },
        502,
      );
    }

    const data = (await res.json()) as Record<string, unknown>;
    if (typeof data.device_code !== "string" || typeof data.user_code !== "string") {
      return c.json(
        {
          configured: false,
          error:
            typeof data.error_description === "string"
              ? data.error_description
              : "GitHub OAuth App does not have Device Flow enabled.",
        },
        400,
      );
    }

    return c.json({
      configured: true,
      deviceCode: data.device_code,
      userCode: data.user_code,
      verificationUri:
        typeof data.verification_uri === "string"
          ? data.verification_uri
          : "https://github.com/login/device",
      expiresIn: typeof data.expires_in === "number" ? data.expires_in : 900,
      interval: typeof data.interval === "number" ? data.interval : 5,
    });
  });

  // GitHub OAuth Device Flow Poll (POST /api/v1/auth/device/poll)
  app.post("/api/v1/auth/device/poll", async (c) => {
    const env = resolveEnv(c.env);
    const clientId = env.GITHUB_CLIENT_ID?.trim();
    if (!clientId) {
      return c.json(
        {
          status: "denied",
          message: "GITHUB_CLIENT_ID is not configured on this server.",
        },
        501,
      );
    }

    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON body." }, 400);
    }

    const parsed = DevicePollSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: "deviceCode is required." }, 400);
    }

    const ghFetch: typeof fetch = options?.githubFetch
      ? (...args) => options.githubFetch!(...args)
      : (...args) => globalThis.fetch(...args);
    const res = await ghFetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "User-Agent": "askpeer/0.1.0",
      },
      body: JSON.stringify({
        client_id: clientId,
        device_code: parsed.data.deviceCode,
        grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      }),
    });

    if (!res.ok) {
      return c.json(
        { error: `GitHub token poll failed (HTTP ${res.status}).` },
        502,
      );
    }

    const data = (await res.json()) as Record<string, unknown>;
    if (typeof data.access_token === "string" && data.access_token) {
      const storage = resolveStorage(env);
      const { token, user } = await exchangeGithubTokenForApiToken({
        githubToken: data.access_token,
        storage,
        encryptionKey: env.ASKPEER_ENCRYPTION_KEY,
        requireExplicitKey: env.NODE_ENV === "production",
        fetchImpl: options?.githubFetch,
      });

      return c.json({
        status: "authorized",
        token,
        user: {
          githubId: user.githubId,
          githubLogin: user.githubLogin,
          displayName: user.displayName,
          avatarUrl: user.avatarUrl,
        },
      });
    }

    const errCode = typeof data.error === "string" ? data.error : "unknown";
    if (errCode === "authorization_pending") {
      return c.json({ status: "pending" });
    }
    if (errCode === "slow_down") {
      return c.json({ status: "slow_down" });
    }
    if (errCode === "expired_token") {
      return c.json({
        status: "expired",
        message: "Device code expired. Re-run `askpeer init`.",
      });
    }
    return c.json({
      status: "denied",
      message:
        typeof data.error_description === "string"
          ? data.error_description
          : "GitHub Device Flow authorization denied.",
    });
  });

  // Session Sync API (POST /api/v1/sync)
  app.post("/api/v1/sync", async (c) => {
    const env = resolveEnv(c.env);
    const storage = resolveStorage(env);

    const user = await authenticateRequest(c.req.raw, storage);
    if (!user) {
      return c.json(
        { error: "Unauthorized: valid Bearer token required." },
        401,
      );
    }

    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON body." }, 400);
    }

    const parsed = SyncSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid sync payload." },
        400,
      );
    }

    let normalizedRepo: string;
    try {
      normalizedRepo = validateRepoSlug(parsed.data.repo).normalized;
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Invalid repo slug." },
        400,
      );
    }

    const allowed = await verifyRepoAccess({
      user,
      repo: normalizedRepo,
      storage,
      kv: resolveKv(env),
      encryptionKey: env.ASKPEER_ENCRYPTION_KEY,
      requireExplicitKey: env.NODE_ENV === "production",
      fetchImpl: options?.githubFetch,
    });
    if (!allowed) {
      return c.json(
        {
          error: `Access denied: @${user.githubLogin} does not have collaborator access to ${normalizedRepo} on GitHub.`,
        },
        403,
      );
    }

    // Defense-in-depth server-side secret redaction pass
    const scrubbed = redactServerDeep(parsed.data);

    const { updatedAt } = await storage.upsertPeerSnapshot({
      userId: user.id,
      repo: normalizedRepo,
      branch: scrubbed.branch,
      touchedFiles: scrubbed.touchedFiles,
      latestTitle: scrubbed.latestTitle,
      gitStatus: scrubbed.gitStatus,
      recentCommits: scrubbed.recentCommits,
      sessions: scrubbed.sessions,
    });

    return c.json({
      ok: true,
      repo: normalizedRepo,
      branch: scrubbed.branch,
      sessionsSynced: scrubbed.sessions.length,
      updatedAt,
    });
  });

  // Streamable HTTP MCP Endpoint (/mcp)
  app.options("/mcp", () => new Response(null, { status: 204, headers: MCP_CORS_HEADERS }));

  app.get("/mcp", () => {
    return new Response(
      JSON.stringify({
        jsonrpc: "2.0",
        id: null,
        error: {
          code: -32000,
          message:
            "Stateless Streamable HTTP MCP endpoint: send JSON-RPC requests via POST /mcp.",
        },
      }),
      {
        status: 405,
        headers: {
          ...MCP_CORS_HEADERS,
          Allow: "POST, OPTIONS",
          "Content-Type": "application/json",
        },
      },
    );
  });

  app.delete("/mcp", () => {
    return new Response(null, {
      status: 405,
      headers: {
        ...MCP_CORS_HEADERS,
        Allow: "POST, OPTIONS",
      },
    });
  });

  app.post("/mcp", async (c) => {
    const env = resolveEnv(c.env);
    const storage = resolveStorage(env);
    const llm = resolveLlm(env);

    const caller = await authenticateRequest(c.req.raw, storage);
    if (!caller) {
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: {
            code: -32001,
            message:
              "Unauthorized: valid `Authorization: Bearer <askpeer_token>` required. Run `npx askpeer@latest init`.",
          },
        }),
        {
          status: 401,
          headers: {
            ...MCP_CORS_HEADERS,
            "Content-Type": "application/json",
            "WWW-Authenticate": 'Bearer realm="askpeer"',
          },
        },
      );
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Parse error: invalid JSON body." },
        }),
        {
          status: 400,
          headers: { ...MCP_CORS_HEADERS, "Content-Type": "application/json" },
        },
      );
    }

    const baseUrl = resolveRequestOrigin(c.req.raw, env.ASKPEER_BASE_URL);
    const acceptHeader = c.req.header("accept") ?? "application/json";
    const wantsSseOnly =
      acceptHeader.includes("text/event-stream") &&
      !acceptHeader.includes("application/json") &&
      !acceptHeader.includes("*/*");

    const runtimeCtx = {
      caller,
      baseUrl,
      storage,
      kv: resolveKv(env),
      llm,
      encryptionKey: env.ASKPEER_ENCRYPTION_KEY,
      requireExplicitKey: env.NODE_ENV === "production",
      githubFetch: options?.githubFetch,
    };

    if (Array.isArray(body)) {
      const responses: JsonRpcResponse[] = [];
      for (const item of body) {
        const resp = await handleMcpRpcMessage(item as JsonRpcRequest, runtimeCtx);
        if (resp) responses.push(resp);
      }
      if (responses.length === 0) {
        return new Response(null, { status: 202, headers: MCP_CORS_HEADERS });
      }
      if (wantsSseOnly) {
        const ssePayload = responses
          .map((r) => `event: message\ndata: ${JSON.stringify(r)}\n\n`)
          .join("");
        return new Response(ssePayload, {
          status: 200,
          headers: {
            ...MCP_CORS_HEADERS,
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-cache",
          },
        });
      }
      return new Response(JSON.stringify(responses), {
        status: 200,
        headers: { ...MCP_CORS_HEADERS, "Content-Type": "application/json" },
      });
    }

    const response = await handleMcpRpcMessage(body as JsonRpcRequest, runtimeCtx);
    if (!response) {
      return new Response(null, { status: 202, headers: MCP_CORS_HEADERS });
    }

    if (wantsSseOnly) {
      return new Response(
        `event: message\ndata: ${JSON.stringify(response)}\n\n`,
        {
          status: 200,
          headers: {
            ...MCP_CORS_HEADERS,
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-cache",
          },
        },
      );
    }

    return new Response(JSON.stringify(response), {
      status: 200,
      headers: { ...MCP_CORS_HEADERS, "Content-Type": "application/json" },
    });
  });

  return app;
}
