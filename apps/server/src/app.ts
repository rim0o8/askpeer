import { refreshSchemaQuery } from "./lib/refresh-schema.js";
import { Hono } from "hono";
import { z } from "zod";
import {
  constantTimeEqualStrings,
  encryptSecret,
  hashApiToken,
  mintMcpSessionId,
  mintRecoveryKey,
  normalizePairingCode,
  signHmacSha256,
  verifyHmacSha256,
  encodeUtf8Base64Url,
  decodeUtf8Base64Url,
} from "./lib/crypto.js";
import {
  authenticateRequest,
  DEFAULT_CANONICAL_BASE_URL,
  exchangeGithubTokenForApiToken,
  fetchGithubUser,
  resolveDynamicOrigin,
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
import {
  buildAuthorizationServerMetadata,
  buildProtectedResourceMetadata,
  createCsrfCookieAndToken,
  createSignedSessionCookie,
  handleDynamicClientRegistration,
  handleTokenEndpoint,
  issueAuthorizationCode,
  normalizeHandle,
  OAUTH_CORS_HEADERS,
  resolveSigningSecret,
  verifyCsrfCookieAndToken,
  verifySignedSessionCookie,
} from "./lib/oauth.js";
import {
  LocalPeerRoomNamespace,
  type DurableObjectNamespaceLike,
} from "./lib/peer-room-do.js";
import { textLimitError, redactServerDeep, redactServerText } from "./lib/redact.js";
import {
  D1SqliteStorageAdapter,
  InMemoryStorageAdapter,
  type D1DatabaseLike,
  type McpSessionRecord,
  type StorageAdapter,
  type UserRecord,
} from "./lib/storage.js";
import { renderInstallSh } from "./routes/install-sh.js";
import { renderJoinRoomHtml } from "./routes/join-page.js";
import { ICON_SVG, renderLandingHtml } from "./routes/landing.js";
import { renderLlmsTxt } from "./routes/llms-txt.js";
import {
  renderOAuthAuthorizeHtml,
  renderOAuthErrorHtml,
} from "./routes/oauth-ui.js";

export interface AskpeerBindings {
  DB?: D1DatabaseLike;
  KV?: KvNamespaceLike;
  PEER_ROOM?: DurableObjectNamespaceLike;
  ASKPEER_ENCRYPTION_KEY?: string;
  ASKPEER_SESSION_SECRET?: string;
  ASKPEER_BASE_URL?: string;
  GEMINI_API_KEY?: string;
  GOOGLE_GENERATIVE_AI_API_KEY?: string;
  ASKPEER_GEMINI_MODEL?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  GITHUB_REPO_URL?: string;
  NODE_ENV?: string;
}

export interface CreateAskpeerAppOptions {
  requireD1?: boolean;
  storage?: StorageAdapter;
  kv?: KvNamespaceLike;
  peerRoomNamespace?: DurableObjectNamespaceLike;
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
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Authorization, Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version",
  "Access-Control-Expose-Headers": "WWW-Authenticate, Mcp-Session-Id",
};

function readProcessEnv(): Partial<AskpeerBindings> {
  if (typeof globalThis.process !== "undefined" && globalThis.process?.env) {
    return globalThis.process.env as unknown as Partial<AskpeerBindings>;
  }
  return {};
}

function buildUnauthorizedMcpResponse(origin: string): Response {
  const resourceMetaUrl = `${origin}/.well-known/oauth-protected-resource`;
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      id: null,
      error: {
        code: -32001,
        message: `Unauthorized: connect via MCP OAuth 2.1 (${origin}/mcp) or pass Authorization: Bearer <token>.`,
      },
    }),
    {
      status: 401,
      headers: {
        ...MCP_CORS_HEADERS,
        "Content-Type": "application/json",
        "WWW-Authenticate": `Bearer resource_metadata="${resourceMetaUrl}"`,
      },
    },
  );
}

function buildRedirectWithAuthCode(
  redirectUri: string,
  code: string,
  state?: string,
): string {
  const target = new URL(redirectUri);
  target.searchParams.set("code", code);
  if (state) {
    target.searchParams.set("state", state);
  }
  return target.toString();
}

export function createAskpeerApp(options?: CreateAskpeerAppOptions) {
  const defaultMemoryStore = options?.storage ?? new InMemoryStorageAdapter();
  const defaultPeerRooms =
    options?.peerRoomNamespace ?? new LocalPeerRoomNamespace();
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

  function resolvePeerRooms(env: AskpeerBindings): DurableObjectNamespaceLike {
    return options?.peerRoomNamespace ?? env.PEER_ROOM ?? defaultPeerRooms;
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

  async function resolveEffectiveEncryptionKey(
    env: AskpeerBindings,
    storage: StorageAdapter,
  ): Promise<string> {
    if (env.ASKPEER_ENCRYPTION_KEY?.trim()) {
      return env.ASKPEER_ENCRYPTION_KEY.trim();
    }
    return storage.getOrCreateSystemSecret("encryption_key_v1");
  }

  const verifiedBindings = new WeakSet<D1DatabaseLike>();
  app.use("*", async (c, next) => {
    const db = resolveEnv(c.env).DB;
    const path = c.req.path;
    if (!db && options?.requireD1 && path !== "/healthz") {
      return c.json({ ready: false, error: "temporarily_unavailable", error_description: "D1 binding is unavailable." }, 503);
    }
    if (db && path !== "/healthz" && (path === "/readyz" || path === "/oauth/token" || !verifiedBindings.has(db))) {
      let ready = false;
      try {
        ready = (await db.prepare(refreshSchemaQuery).first<{ ready: number }>())?.ready === 1;
      } catch {
        // Missing columns and unavailable bindings must also fail readiness.
      }
      if (!ready) {
        verifiedBindings.delete(db);
        return c.json({ ready: false, error: "temporarily_unavailable",
          error_description: "Check D1 connectivity and refresh-family migration 0003." },
          503, { ...OAUTH_CORS_HEADERS, "Retry-After": "5", "Cache-Control": "no-store" });
      }
      verifiedBindings.add(db);
    }
    await next();
  });
  app.get("/healthz", (c) => c.json({ ok: true, service: "askpeer", version: "0.2.0" }));
  app.get("/readyz", (c) => c.json({ ready: true }));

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

  // ===========================================================================
  // OAuth 2.1 Discovery + Dynamic Client Registration + Authorize + Token
  // ===========================================================================
  for (const wellKnownPath of [
    "/.well-known/oauth-protected-resource",
    "/.well-known/oauth-protected-resource/mcp",
  ]) {
    app.options(wellKnownPath, () => {
      return new Response(null, { status: 204, headers: OAUTH_CORS_HEADERS });
    });
    app.get(wellKnownPath, (c) => {
      const env = resolveEnv(c.env);
      const origin = resolveDynamicOrigin(c.req.raw, env.ASKPEER_BASE_URL);
      return new Response(
        JSON.stringify(buildProtectedResourceMetadata(origin)),
        {
          status: 200,
          headers: {
            ...OAUTH_CORS_HEADERS,
            "Content-Type": "application/json",
            "Cache-Control": "public, max-age=60",
          },
        },
      );
    });
  }

  app.options("/.well-known/oauth-authorization-server", () => {
    return new Response(null, { status: 204, headers: OAUTH_CORS_HEADERS });
  });

  app.get("/.well-known/oauth-authorization-server", (c) => {
    const env = resolveEnv(c.env);
    const origin = resolveDynamicOrigin(c.req.raw, env.ASKPEER_BASE_URL);
    return new Response(
      JSON.stringify(buildAuthorizationServerMetadata(origin)),
      {
        status: 200,
        headers: {
          ...OAUTH_CORS_HEADERS,
          "Content-Type": "application/json",
          "Cache-Control": "public, max-age=60",
        },
      },
    );
  });

  // RFC 7591 Dynamic Client Registration (POST /oauth/register)
  app.options("/oauth/register", () => {
    return new Response(null, { status: 204, headers: OAUTH_CORS_HEADERS });
  });

  app.post("/oauth/register", async (c) => {
    const env = resolveEnv(c.env);
    const storage = resolveStorage(env);

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return new Response(
        JSON.stringify({
          error: "invalid_client_metadata",
          error_description: "Invalid JSON body.",
        }),
        {
          status: 400,
          headers: {
            ...OAUTH_CORS_HEADERS,
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
          },
        },
      );
    }

    const result = await handleDynamicClientRegistration(body, storage);
    return new Response(JSON.stringify(result.payload), {
      status: result.status,
      headers: {
        ...OAUTH_CORS_HEADERS,
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      },
    });
  });

  // Browser Authorization UI (GET /oauth/authorize)
  app.get("/oauth/authorize", async (c) => {
    const env = resolveEnv(c.env);
    const storage = resolveStorage(env);
    const kv = resolveKv(env);
    const origin = resolveDynamicOrigin(c.req.raw, env.ASKPEER_BASE_URL);
    const isHttps = origin.startsWith("https://");

    const clientId = (c.req.query("client_id") ?? "").trim();
    const redirectUri = (c.req.query("redirect_uri") ?? "").trim();
    const responseType = (c.req.query("response_type") ?? "").trim();
    const codeChallenge = (c.req.query("code_challenge") ?? "").trim();
    const codeChallengeMethod = (
      c.req.query("code_challenge_method") ?? ""
    ).trim();
    const state = c.req.query("state") ?? "";
    const scope = (c.req.query("scope") ?? "mcp:tools").trim() || "mcp:tools";
    const resource = (c.req.query("resource") ?? "").trim();
    const forceSwitch = c.req.query("switch") === "1";

    if (!clientId) {
      return new Response(
        renderOAuthErrorHtml({
          title: "Missing client_id",
          message: "Dynamic client registration is required before /oauth/authorize.",
          origin,
        }),
        { status: 400, headers: { "Content-Type": "text/html; charset=utf-8" } },
      );
    }

    const client = await storage.getOAuthClient(clientId);
    if (!client) {
      return new Response(
        renderOAuthErrorHtml({
          title: "Unknown OAuth Client",
          message: `Client "${clientId}" is not registered on this server.`,
          origin,
        }),
        { status: 400, headers: { "Content-Type": "text/html; charset=utf-8" } },
      );
    }

    if (!redirectUri || !client.redirectUris.includes(redirectUri)) {
      return new Response(
        renderOAuthErrorHtml({
          title: "Invalid redirect_uri",
          message:
            "The requested redirect_uri does not exactly match any registered redirect_uris for this client.",
          origin,
        }),
        { status: 400, headers: { "Content-Type": "text/html; charset=utf-8" } },
      );
    }

    if (responseType !== "code") {
      return new Response(
        renderOAuthErrorHtml({
          title: "Unsupported response_type",
          message: 'OAuth 2.1 authorization requires response_type="code".',
          origin,
        }),
        { status: 400, headers: { "Content-Type": "text/html; charset=utf-8" } },
      );
    }

    if (
      !codeChallenge ||
      codeChallengeMethod !== "S256" ||
      !/^[A-Za-z0-9_-]{43,128}$/.test(codeChallenge)
    ) {
      return new Response(
        renderOAuthErrorHtml({
          title: "PKCE S256 Required",
          message:
            'OAuth 2.1 requires code_challenge (43-128 base64url chars) and code_challenge_method="S256".',
          origin,
        }),
        { status: 400, headers: { "Content-Type": "text/html; charset=utf-8" } },
      );
    }

    const signingSecret = await resolveSigningSecret({
      explicitSecret: env.ASKPEER_SESSION_SECRET || env.ASKPEER_ENCRYPTION_KEY,
      storage,
      kv,
    });

    const cookieHeader = c.req.header("cookie");
    const sessionUser = await verifySignedSessionCookie({
      cookieHeader,
      secret: signingSecret,
      storage,
    });

    const csrf = await createCsrfCookieAndToken({
      clientId,
      secret: signingSecret,
      existingCookieHeader: cookieHeader,
      isHttps,
    });

    const githubWebOAuthEnabled = Boolean(
      env.GITHUB_CLIENT_ID?.trim() && env.GITHUB_CLIENT_SECRET?.trim(),
    );

    const html = renderOAuthAuthorizeHtml({
      origin,
      clientName: client.clientName,
      clientId,
      redirectUri,
      responseType,
      codeChallenge,
      codeChallengeMethod,
      state,
      scope,
      resource,
      csrfToken: csrf.formToken,
      sessionUser: sessionUser
        ? {
            handle: sessionUser.githubLogin,
            displayName: sessionUser.displayName,
            githubVerified: sessionUser.githubId > 0,
          }
        : null,
      forceSwitch,
      githubWebOAuthEnabled,
    });

    return new Response(html, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Set-Cookie": csrf.setCookieHeader,
      },
    });
  });

  // Browser Authorization Submission (POST /oauth/authorize)
  app.post("/oauth/authorize", async (c) => {
    const env = resolveEnv(c.env);
    const storage = resolveStorage(env);
    const kv = resolveKv(env);
    const origin = resolveDynamicOrigin(c.req.raw, env.ASKPEER_BASE_URL);
    const isHttps = origin.startsWith("https://");

    const contentType = c.req.header("content-type") ?? "";
    let form: Record<string, string> = {};
    if (contentType.includes("application/json")) {
      try {
        const j = (await c.req.json()) as Record<string, unknown>;
        for (const [k, v] of Object.entries(j)) {
          if (typeof v === "string") form[k] = v;
        }
      } catch {
        return new Response("Invalid request body.", { status: 400 });
      }
    } else {
      const bodyText = await c.req.text();
      const sp = new URLSearchParams(bodyText);
      sp.forEach((v, k) => {
        form[k] = v;
      });
    }

    const fieldLimitError = textLimitError(form);
    if (fieldLimitError) return new Response(fieldLimitError, { status: 413 });

    const clientId = (form.client_id ?? "").trim();
    const redirectUri = (form.redirect_uri ?? "").trim();
    const responseType = (form.response_type ?? "").trim();
    const codeChallenge = (form.code_challenge ?? "").trim();
    const codeChallengeMethod = (form.code_challenge_method ?? "").trim();
    const state = form.state ?? "";
    const scope = (form.scope ?? "mcp:tools").trim() || "mcp:tools";
    const resource = (form.resource ?? "").trim();
    const csrfToken = (form.csrf_token ?? "").trim();
    const mode = (form.mode ?? "handle").trim();

    const client = clientId ? await storage.getOAuthClient(clientId) : null;
    if (
      !client ||
      !redirectUri ||
      !client.redirectUris.includes(redirectUri) ||
      responseType !== "code" ||
      codeChallengeMethod !== "S256" ||
      !/^[A-Za-z0-9_-]{43,128}$/.test(codeChallenge)
    ) {
      return new Response(
        renderOAuthErrorHtml({
          title: "Invalid Authorization Request",
          message:
            "Missing or mismatched client_id, redirect_uri, response_type=code, or PKCE S256 parameters.",
          origin,
        }),
        { status: 400, headers: { "Content-Type": "text/html; charset=utf-8" } },
      );
    }

    const signingSecret = await resolveSigningSecret({
      explicitSecret: env.ASKPEER_SESSION_SECRET || env.ASKPEER_ENCRYPTION_KEY,
      storage,
      kv,
    });

    const cookieHeader = c.req.header("cookie");
    const csrfValid = await verifyCsrfCookieAndToken({
      cookieHeader,
      formToken: csrfToken,
      clientId,
      secret: signingSecret,
    });

    if (!csrfValid) {
      return new Response(
        renderOAuthErrorHtml({
          title: "CSRF Verification Failed",
          message:
            "Your authorization session expired or the CSRF token did not match. Reload the authorization page and try again.",
          origin,
        }),
        { status: 403, headers: { "Content-Type": "text/html; charset=utf-8" } },
      );
    }

    const sessionUser = await verifySignedSessionCookie({
      cookieHeader,
      secret: signingSecret,
      storage,
    });

    const githubWebOAuthEnabled = Boolean(
      env.GITHUB_CLIENT_ID?.trim() && env.GITHUB_CLIENT_SECRET?.trim(),
    );

    const renderFormError = async (
      status: number,
      errorMessage: string,
      extra?: {
        requireRecoveryForHandle?: string;
        prefillHandle?: string;
        prefillDisplayName?: string;
      },
    ) => {
      const freshCsrf = await createCsrfCookieAndToken({
        clientId,
        secret: signingSecret,
        existingCookieHeader: cookieHeader,
        isHttps,
      });
      const html = renderOAuthAuthorizeHtml({
        origin,
        clientName: client.clientName,
        clientId,
        redirectUri,
        responseType,
        codeChallenge,
        codeChallengeMethod,
        state,
        scope,
        resource,
        csrfToken: freshCsrf.formToken,
        sessionUser: sessionUser
          ? {
              handle: sessionUser.githubLogin,
              displayName: sessionUser.displayName,
              githubVerified: sessionUser.githubId > 0,
            }
          : null,
        forceSwitch: true,
        githubWebOAuthEnabled,
        errorMessage,
        ...extra,
      });
      return new Response(html, {
        status,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "Set-Cookie": freshCsrf.setCookieHeader,
        },
      });
    };

    // Allow signed-in user to view/rotate their Recovery Key right on /oauth/authorize
    if (mode === "rotate_recovery") {
      if (!sessionUser) {
        return renderFormError(401, "Session expired. Please sign in again.");
      }
      const newRecoveryKey = mintRecoveryKey();
      const newHash = await hashApiToken(newRecoveryKey);
      await storage.updateUserRecoveryKeyHash(sessionUser.id, newHash);
      const freshCsrf = await createCsrfCookieAndToken({
        clientId,
        secret: signingSecret,
        existingCookieHeader: cookieHeader,
        isHttps,
      });
      const html = renderOAuthAuthorizeHtml({
        origin,
        clientName: client.clientName,
        clientId,
        redirectUri,
        responseType,
        codeChallenge,
        codeChallengeMethod,
        state,
        scope,
        resource,
        csrfToken: freshCsrf.formToken,
        sessionUser: {
          handle: sessionUser.githubLogin,
          displayName: sessionUser.displayName,
          githubVerified: sessionUser.githubId > 0,
        },
        forceSwitch: false,
        githubWebOAuthEnabled,
        revealedRecoveryKey: newRecoveryKey,
      });
      return new Response(html, {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "Set-Cookie": freshCsrf.setCookieHeader,
        },
      });
    }

    let authorizedUser: UserRecord | null = null;
    let newlyIssuedRecoveryKey: string | null = null;

    if (mode === "session") {
      if (!sessionUser) {
        return renderFormError(
          401,
          "Your browser session expired. Please enter your @handle to continue.",
        );
      }
      await storage.touchUserLastSeen(sessionUser.id);
      authorizedUser = sessionUser;
    } else if (mode === "handle") {
      const rawHandle = form.handle ?? "";
      const rawDisplayName = (form.display_name ?? "").trim();
      const rawRecoveryKey = (form.recovery_key ?? "").trim();

      let normalizedHandle: string;
      try {
        normalizedHandle = normalizeHandle(rawHandle);
      } catch (err) {
        return renderFormError(
          400,
          err instanceof Error ? err.message : "Invalid handle.",
          {
            prefillHandle: rawHandle.replace(/^@+/, ""),
            prefillDisplayName: rawDisplayName,
          },
        );
      }

      const existing = await storage.getUserByLogin(normalizedHandle);
      if (!existing) {
        // Brand-new handle: mint Recovery Key, store hash, create user!
        newlyIssuedRecoveryKey = mintRecoveryKey();
        const recoveryKeyHash = await hashApiToken(newlyIssuedRecoveryKey);
        const cleanDisplay = rawDisplayName
          ? redactServerText(rawDisplayName).slice(0, 80)
          : null;
        authorizedUser = await storage.createQuickHandleUser({
          handle: normalizedHandle,
          displayName: cleanDisplay,
          recoveryKeyHash,
        });
      } else {
        // Handle already claimed -> enforce Anti-Hijack!
        const ownsCookie = sessionUser && sessionUser.id === existing.id;
        let validRecovery = false;
        if (!ownsCookie && rawRecoveryKey && existing.recoveryKeyHash) {
          const candidateHash = await hashApiToken(rawRecoveryKey);
          validRecovery = constantTimeEqualStrings(
            candidateHash,
            existing.recoveryKeyHash,
          );
        }

        if (!ownsCookie && !validRecovery) {
          const ghHint =
            existing.githubId > 0
              ? " verify via GitHub below,"
              : "";
          return renderFormError(
            403,
            `Handle @${normalizedHandle} is already claimed. Enter its Recovery Key,${ghHint} or pick a new handle.`,
            {
              requireRecoveryForHandle: normalizedHandle,
              prefillHandle: normalizedHandle,
              prefillDisplayName: rawDisplayName,
            },
          );
        }

        await storage.touchUserLastSeen(existing.id);
        authorizedUser = existing;
      }
    } else if (mode === "github") {
      const ghToken = (form.github_token ?? "").trim();
      if (!ghToken) {
        return renderFormError(400, "GitHub Personal Access Token is required.");
      }

      let ghUser;
      try {
        ghUser = await fetchGithubUser(ghToken, options?.githubFetch);
      } catch (err) {
        return renderFormError(
          401,
          err instanceof Error
            ? err.message
            : "GitHub token verification failed.",
        );
      }

      const encKey = await resolveEffectiveEncryptionKey(env, storage);
      const encryptedGithubToken = await encryptSecret(ghToken, encKey, false);

      const byGhId = await storage.getUserByGithubId(ghUser.id);
      if (byGhId) {
        authorizedUser = await storage.upsertUser({
          githubId: ghUser.id,
          githubLogin: ghUser.login,
          displayName: ghUser.name,
          avatarUrl: ghUser.avatar_url,
          encryptedGithubToken,
        });
      } else {
        const byLogin = await storage.getUserByLogin(ghUser.login);
        if (byLogin) {
          if (sessionUser && sessionUser.id === byLogin.id) {
            authorizedUser = await storage.linkGithubToUser({
              userId: byLogin.id,
              githubId: ghUser.id,
              githubLogin: ghUser.login,
              displayName: ghUser.name,
              avatarUrl: ghUser.avatar_url,
              encryptedGithubToken,
            });
          } else {
            return renderFormError(
              403,
              `Handle @${ghUser.login.toLowerCase()} was already claimed via Quick Handle without GitHub linked. Sign in with its Recovery Key first to link GitHub.`,
              {
                requireRecoveryForHandle: ghUser.login.toLowerCase(),
                prefillHandle: ghUser.login.toLowerCase(),
              },
            );
          }
        } else {
          newlyIssuedRecoveryKey = mintRecoveryKey();
          const recoveryKeyHash = await hashApiToken(newlyIssuedRecoveryKey);
          const created = await storage.upsertUser({
            githubId: ghUser.id,
            githubLogin: ghUser.login,
            displayName: ghUser.name,
            avatarUrl: ghUser.avatar_url,
            encryptedGithubToken,
          });
          await storage.updateUserRecoveryKeyHash(created.id, recoveryKeyHash);
          authorizedUser = created;
        }
      }
    } else {
      return renderFormError(400, `Unsupported authorization mode "${mode}".`);
    }

    const authCode = await issueAuthorizationCode({
      clientId: client.clientId,
      userId: authorizedUser!.id,
      redirectUri,
      codeChallenge,
      codeChallengeMethod,
      scope,
      resource: resource || null,
      storage,
    });

    const sessionCookie = await createSignedSessionCookie({
      user: authorizedUser!,
      secret: signingSecret,
      isHttps,
    });

    const location = buildRedirectWithAuthCode(
      redirectUri,
      authCode,
      state || undefined,
    );

    const headers = new Headers({
      Location: location,
      "Cache-Control": "no-store",
      "Set-Cookie": sessionCookie,
    });
    if (newlyIssuedRecoveryKey) {
      headers.set("X-Askpeer-Recovery-Key", newlyIssuedRecoveryKey);
    }

    return new Response(null, { status: 302, headers });
  });

  // Optional GitHub Web OAuth Flow (/oauth/github/start & /oauth/github/callback)
  app.get("/oauth/github/start", async (c) => {
    const env = resolveEnv(c.env);
    const storage = resolveStorage(env);
    const kv = resolveKv(env);
    const origin = resolveDynamicOrigin(c.req.raw, env.ASKPEER_BASE_URL);
    const ghClientId = env.GITHUB_CLIENT_ID?.trim();
    const ghClientSecret = env.GITHUB_CLIENT_SECRET?.trim();

    if (!ghClientId || !ghClientSecret) {
      return new Response(
        renderOAuthErrorHtml({
          title: "GitHub Web OAuth Not Configured",
          message:
            "Use Quick Handle auth or paste a `gh auth token` on the authorize page.",
          origin,
        }),
        { status: 501, headers: { "Content-Type": "text/html; charset=utf-8" } },
      );
    }

    const signingSecret = await resolveSigningSecret({
      explicitSecret: env.ASKPEER_SESSION_SECRET || env.ASKPEER_ENCRYPTION_KEY,
      storage,
      kv,
    });

    const returnQuery = new URL(c.req.url).searchParams.toString();
    const payloadB64 = encodeUtf8Base64Url(
      JSON.stringify({ q: returnQuery, exp: Math.floor(Date.now() / 1000) + 600 }),
    );
    const sig = await signHmacSha256(`ghoauth.${payloadB64}`, signingSecret);
    const ghUrl = new URL("https://github.com/login/oauth/authorize");
    ghUrl.searchParams.set("client_id", ghClientId);
    ghUrl.searchParams.set("redirect_uri", `${origin}/oauth/github/callback`);
    ghUrl.searchParams.set("scope", "repo read:user");
    ghUrl.searchParams.set("state", `${payloadB64}.${sig}`);
    return Response.redirect(ghUrl.toString(), 302);
  });

  app.get("/oauth/github/callback", async (c) => {
    const env = resolveEnv(c.env);
    const storage = resolveStorage(env);
    const kv = resolveKv(env);
    const origin = resolveDynamicOrigin(c.req.raw, env.ASKPEER_BASE_URL);
    const isHttps = origin.startsWith("https://");
    const ghClientId = env.GITHUB_CLIENT_ID?.trim();
    const ghClientSecret = env.GITHUB_CLIENT_SECRET?.trim();
    const code = (c.req.query("code") ?? "").trim();
    const stateParam = (c.req.query("state") ?? "").trim();

    if (!ghClientId || !ghClientSecret || !code || !stateParam.includes(".")) {
      return new Response(
        renderOAuthErrorHtml({
          title: "GitHub Callback Failed",
          message: "Missing GitHub authorization code or state.",
          origin,
        }),
        { status: 400, headers: { "Content-Type": "text/html; charset=utf-8" } },
      );
    }

    const signingSecret = await resolveSigningSecret({
      explicitSecret: env.ASKPEER_SESSION_SECRET || env.ASKPEER_ENCRYPTION_KEY,
      storage,
      kv,
    });
    const dot = stateParam.indexOf(".");
    const payloadB64 = stateParam.slice(0, dot);
    const sig = stateParam.slice(dot + 1);
    const okSig = await verifyHmacSha256(
      `ghoauth.${payloadB64}`,
      sig,
      signingSecret,
    );
    if (!okSig) {
      return new Response("Invalid state signature.", { status: 403 });
    }
    const decoded = JSON.parse(decodeUtf8Base64Url(payloadB64)) as {
      q: string;
      exp: number;
    };
    if (decoded.exp <= Math.floor(Date.now() / 1000)) {
      return new Response("Expired OAuth state.", { status: 400 });
    }

    const ghFetch: typeof fetch = options?.githubFetch
      ? (...args) => options.githubFetch!(...args)
      : (...args) => globalThis.fetch(...args);
    const tokRes = await ghFetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "User-Agent": "askpeer/0.2.0",
      },
      body: JSON.stringify({
        client_id: ghClientId,
        client_secret: ghClientSecret,
        code,
        redirect_uri: `${origin}/oauth/github/callback`,
      }),
    });
    const tokData = (await tokRes.json()) as { access_token?: string };
    if (!tokData.access_token) {
      return new Response("Failed to exchange GitHub OAuth code.", {
        status: 401,
      });
    }

    const ghUser = await fetchGithubUser(
      tokData.access_token,
      options?.githubFetch,
    );
    const encKey = await resolveEffectiveEncryptionKey(env, storage);
    const encryptedGithubToken = await encryptSecret(
      tokData.access_token,
      encKey,
      false,
    );
    const user = await storage.upsertUser({
      githubId: ghUser.id,
      githubLogin: ghUser.login,
      displayName: ghUser.name,
      avatarUrl: ghUser.avatar_url,
      encryptedGithubToken,
    });
    const sessionCookie = await createSignedSessionCookie({
      user,
      secret: signingSecret,
      isHttps,
    });

    return new Response(null, {
      status: 302,
      headers: {
        Location: `/oauth/authorize?${decoded.q}`,
        "Set-Cookie": sessionCookie,
        "Cache-Control": "no-store",
      },
    });
  });

  // OAuth 2.1 Token Endpoint (POST /oauth/token)
  app.options("/oauth/token", () => {
    return new Response(null, { status: 204, headers: OAUTH_CORS_HEADERS });
  });

  app.post("/oauth/token", async (c) => {
    const env = resolveEnv(c.env);
    const storage = resolveStorage(env);
    const contentType = c.req.header("content-type") ?? "";

    const params: Record<string, string> = {};
    if (contentType.includes("application/json")) {
      try {
        const raw = (await c.req.json()) as Record<string, unknown>;
        for (const [k, v] of Object.entries(raw)) {
          if (typeof v === "string") params[k] = v;
        }
      } catch {
        return new Response(
          JSON.stringify({
            error: "invalid_request",
            error_description: "Invalid JSON body.",
          }),
          {
            status: 400,
            headers: {
              ...OAUTH_CORS_HEADERS,
              "Content-Type": "application/json",
              "Cache-Control": "no-store",
            },
          },
        );
      }
    } else {
      const text = await c.req.text();
      const sp = new URLSearchParams(text);
      sp.forEach((v, k) => {
        params[k] = v;
      });
    }

    const result = await handleTokenEndpoint({
      params,
      authHeader: c.req.header("authorization"),
      storage,
    });

    return new Response(JSON.stringify(result.payload), {
      status: result.status,
      headers: {
        ...OAUTH_CORS_HEADERS,
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        Pragma: "no-cache",
      },
    });
  });

  // ===========================================================================
  // Public Pages: /, /join/:code, /llms.txt, /install.sh
  // ===========================================================================

  // Browser Join Guide Page (GET /join/:code)
  app.get("/join/:code", async (c) => {
    const env = resolveEnv(c.env);
    const storage = resolveStorage(env);
    const origin = resolveDynamicOrigin(c.req.raw, env.ASKPEER_BASE_URL);
    const rawCode = c.req.param("code") ?? "";
    const normalizedCode = normalizePairingCode(rawCode);

    const room = await storage.getPeerSessionByCode(normalizedCode);
    if (!room) {
      return new Response(
        renderJoinRoomHtml({
          origin,
          code: normalizedCode || rawCode,
          found: false,
        }),
        {
          status: 404,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
          },
        },
      );
    }

    const members = await storage.listPeerSessionMembers(room.id);
    return new Response(
      renderJoinRoomHtml({
        origin,
        code: room.code,
        found: true,
        roomName: room.name,
        memberCount: members.length,
      }),
      {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
        },
      },
    );
  });

  // English Landing Page (GET /)
  app.get("/", (c) => {
    const env = resolveEnv(c.env);
    const liveOrigin = resolveDynamicOrigin(c.req.raw);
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
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy":
          "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; media-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'",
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

  // ===========================================================================
  // v0.1 CLI Endpoints (/api/v1/auth/*, /api/v1/sync) — 100% Backward Compatible
  // ===========================================================================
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
      const message =
        err instanceof Error ? err.message : "Authentication failed.";
      const status = message.includes("Invalid GitHub token") ? 401 : 500;
      return c.json({ error: message }, status);
    }
  });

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
        "User-Agent": "askpeer/0.2.0",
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
    if (
      typeof data.device_code !== "string" ||
      typeof data.user_code !== "string"
    ) {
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
        "User-Agent": "askpeer/0.2.0",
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

    const fieldLimitError = textLimitError(raw);
    if (fieldLimitError) return c.json({ error: fieldLimitError }, 413);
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

  // ===========================================================================
  // Streamable HTTP MCP Endpoint (/mcp) — OAuth 2.1 + Mcp-Session-Id + v0.1 Bearer
  // ===========================================================================
  app.options("/mcp", () => {
    return new Response(null, { status: 204, headers: MCP_CORS_HEADERS });
  });

  app.get("/mcp", async (c) => {
    const env = resolveEnv(c.env);
    const storage = resolveStorage(env);
    const origin = resolveDynamicOrigin(c.req.raw, env.ASKPEER_BASE_URL);

    const caller = await authenticateRequest(c.req.raw, storage);
    if (!caller) {
      return buildUnauthorizedMcpResponse(origin);
    }

    const reqSessionId = c.req.header("mcp-session-id")?.trim();
    if (reqSessionId) {
      await storage.touchMcpSession(reqSessionId, caller.id);
    }

    return new Response(
      JSON.stringify({
        jsonrpc: "2.0",
        id: null,
        error: {
          code: -32000,
          message:
            "Streamable HTTP MCP endpoint: send JSON-RPC requests via POST /mcp.",
        },
      }),
      {
        status: 405,
        headers: {
          ...MCP_CORS_HEADERS,
          Allow: "POST, DELETE, OPTIONS",
          "Content-Type": "application/json",
        },
      },
    );
  });

  app.delete("/mcp", async (c) => {
    const env = resolveEnv(c.env);
    const storage = resolveStorage(env);
    const origin = resolveDynamicOrigin(c.req.raw, env.ASKPEER_BASE_URL);

    const caller = await authenticateRequest(c.req.raw, storage);
    if (!caller) {
      return buildUnauthorizedMcpResponse(origin);
    }

    const reqSessionId = c.req.header("mcp-session-id")?.trim();
    if (!reqSessionId) {
      return new Response(
        JSON.stringify({ error: "Mcp-Session-Id header is required." }),
        {
          status: 400,
          headers: { ...MCP_CORS_HEADERS, "Content-Type": "application/json" },
        },
      );
    }

    const deleted = await storage.deleteMcpSession(reqSessionId, caller.id);
    if (!deleted) {
      return new Response(
        JSON.stringify({ error: "MCP session not found." }),
        {
          status: 404,
          headers: { ...MCP_CORS_HEADERS, "Content-Type": "application/json" },
        },
      );
    }

    return new Response(null, { status: 204, headers: MCP_CORS_HEADERS });
  });

  app.post("/mcp", async (c) => {
    const env = resolveEnv(c.env);
    const storage = resolveStorage(env);
    const peerRoomNamespace = resolvePeerRooms(env);
    const llm = resolveLlm(env);
    const origin = resolveDynamicOrigin(c.req.raw, env.ASKPEER_BASE_URL);

    const caller = await authenticateRequest(c.req.raw, storage);
    if (!caller) {
      return buildUnauthorizedMcpResponse(origin);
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

    if (Array.isArray(body)) {
      const error = textLimitError(body);
      if (error) return c.json({ jsonrpc: "2.0", id: null, error: { code: -32602, message: error } }, 413, MCP_CORS_HEADERS);
    }

    const reqSessionId = c.req.header("mcp-session-id")?.trim();
    const isInitCall = Array.isArray(body)
      ? body.some(
          (item) =>
            item &&
            typeof item === "object" &&
            (item as JsonRpcRequest).method === "initialize",
        )
      : Boolean(
          body &&
            typeof body === "object" &&
            (body as JsonRpcRequest).method === "initialize",
        );

    let mcpSession: McpSessionRecord | null = null;
    if (reqSessionId) {
      mcpSession = await storage.getMcpSession(reqSessionId, caller.id);
      if (mcpSession) {
        await storage.touchMcpSession(reqSessionId, caller.id);
      } else if (!isInitCall) {
        const rawAuth = c.req.header("authorization") ?? "";
        const isOAuthToken = /^Bearer\s+apo_at_/i.test(rawAuth);
        if (isOAuthToken) {
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: null,
              error: {
                code: -32001,
                message:
                  "MCP session not found or terminated. Re-run initialize to start a new session.",
              },
            }),
            {
              status: 404,
              headers: {
                ...MCP_CORS_HEADERS,
                "Content-Type": "application/json",
              },
            },
          );
        }
      }
    }

    let issuedSessionId: string | null = mcpSession?.id ?? null;

    const onInitializeSession = async (info: {
      protocolVersion: string;
      clientInfo: Record<string, unknown> | null;
    }) => {
      const newSessionId = mintMcpSessionId();
      mcpSession = await storage.createMcpSession({
        id: newSessionId,
        userId: caller.id,
        activeSessionId: caller.activeSessionId ?? null,
        clientInfo: info.clientInfo,
        protocolVersion: info.protocolVersion,
      });
      issuedSessionId = newSessionId;
    };

    const acceptHeader = c.req.header("accept") ?? "application/json";
    const wantsSseOnly =
      acceptHeader.includes("text/event-stream") &&
      !acceptHeader.includes("application/json") &&
      !acceptHeader.includes("*/*");

    const buildResponseHeaders = (contentType?: string): Record<string, string> => {
      const h: Record<string, string> = { ...MCP_CORS_HEADERS };
      if (contentType) h["Content-Type"] = contentType;
      if (issuedSessionId) h["Mcp-Session-Id"] = issuedSessionId;
      return h;
    };

    const makeRuntimeCtx = () => ({
      caller,
      baseUrl: origin,
      storage,
      peerRoomNamespace,
      mcpSession,
      onInitializeSession,
      kv: resolveKv(env),
      llm,
      encryptionKey: env.ASKPEER_ENCRYPTION_KEY,
      requireExplicitKey: env.NODE_ENV === "production",
      githubFetch: options?.githubFetch,
    });

    if (Array.isArray(body)) {
      const responses: JsonRpcResponse[] = [];
      for (const item of body) {
        const resp = await handleMcpRpcMessage(
          item as JsonRpcRequest,
          makeRuntimeCtx(),
        );
        if (resp) responses.push(resp);
      }
      if (responses.length === 0) {
        return new Response(null, {
          status: 202,
          headers: buildResponseHeaders(),
        });
      }
      if (wantsSseOnly) {
        const ssePayload = responses
          .map((r) => `event: message\ndata: ${JSON.stringify(r)}\n\n`)
          .join("");
        return new Response(ssePayload, {
          status: 200,
          headers: {
            ...buildResponseHeaders("text/event-stream; charset=utf-8"),
            "Cache-Control": "no-cache",
          },
        });
      }
      return new Response(JSON.stringify(responses), {
        status: 200,
        headers: buildResponseHeaders("application/json"),
      });
    }

    const response = await handleMcpRpcMessage(
      body as JsonRpcRequest,
      makeRuntimeCtx(),
    );
    if (!response) {
      return new Response(null, {
        status: 202,
        headers: buildResponseHeaders(),
      });
    }

    if (wantsSseOnly) {
      return new Response(
        `event: message\ndata: ${JSON.stringify(response)}\n\n`,
        {
          status: 200,
          headers: {
            ...buildResponseHeaders("text/event-stream; charset=utf-8"),
            "Cache-Control": "no-cache",
          },
        },
      );
    }

    return new Response(JSON.stringify(response), {
      status: 200,
      headers: buildResponseHeaders("application/json"),
    });
  });

  return app;
}
