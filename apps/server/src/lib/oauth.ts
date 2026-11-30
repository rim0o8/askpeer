import {
  computePkceS256Challenge,
  constantTimeEqualStrings,
  decodeUtf8Base64Url,
  encodeUtf8Base64Url,
  hashApiToken,
  mintOAuthAccessToken,
  mintOAuthClientSecret,
  mintOAuthCode,
  mintOAuthRefreshToken,
  randomId,
  signHmacSha256,
  verifyHmacSha256,
} from "./crypto.js";
import type { KvNamespaceLike } from "./github.js";
import type { StorageAdapter, UserRecord } from "./storage.js";

export const OAUTH_CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers":
    "Authorization, Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version",
  "Access-Control-Expose-Headers": "WWW-Authenticate, Mcp-Session-Id",
};

export const SESSION_COOKIE_NAME = "askpeer_session";
export const CSRF_COOKIE_NAME = "askpeer_csrf";
export const ACCESS_TOKEN_TTL_SECONDS = 3600;
export const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 3600;
export const AUTH_CODE_TTL_MS = 5 * 60 * 1000;

const HANDLE_REGEX = /^[a-z0-9][a-z0-9_-]{1,30}$/;
const RESERVED_HANDLES = new Set(["all", "admin", "system", "oauth", "mcp"]);
const FORBIDDEN_URI_SCHEMES = new Set([
  "javascript:",
  "data:",
  "vbscript:",
  "blob:",
  "file:",
  "about:",
]);

export function normalizeHandle(raw: string): string {
  const clean = raw.trim().replace(/^@+/, "").toLowerCase();
  if (!HANDLE_REGEX.test(clean)) {
    throw new Error(
      "Handle must be 2-31 lowercase characters using a-z, 0-9, _ or - (starting with a letter or digit).",
    );
  }
  if (RESERVED_HANDLES.has(clean)) {
    throw new Error(`Handle "@${clean}" is reserved. Please pick another handle.`);
  }
  return clean;
}

export function validateRedirectUri(rawUri: string): string {
  const trimmed = rawUri.trim();
  if (!trimmed || trimmed.length > 2048) {
    throw new Error("Invalid redirect_uri.");
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid redirect_uri "${trimmed}": must be a valid URI.`);
  }

  const protocol = parsed.protocol.toLowerCase();
  if (FORBIDDEN_URI_SCHEMES.has(protocol)) {
    throw new Error(
      `Forbidden redirect_uri scheme "${protocol}".`,
    );
  }

  if (parsed.hash) {
    throw new Error("redirect_uri must not contain a URI fragment (#).");
  }

  if (protocol === "http:") {
    const host = parsed.hostname.toLowerCase();
    const isLoopback =
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "[::1]" ||
      host === "::1";
    if (!isLoopback) {
      throw new Error(
        "Plain http:// redirect_uri is only permitted for loopback hosts (localhost, 127.0.0.1, [::1]). Use https:// or a native app custom URI scheme.",
      );
    }
    return trimmed;
  }

  if (protocol === "https:") {
    if (!parsed.hostname) {
      throw new Error("https:// redirect_uri must include a hostname.");
    }
    return trimmed;
  }

  // Custom native app URI schemes (e.g. cursor://..., claude://..., vscode://..., orca://...)
  if (!/^[a-z][a-z0-9+.-]*:$/.test(protocol)) {
    throw new Error(`Unsupported redirect_uri scheme "${protocol}".`);
  }

  return trimmed;
}

export function buildProtectedResourceMetadata(origin: string) {
  return {
    resource: `${origin}/mcp`,
    authorization_servers: [origin],
    bearer_methods_supported: ["header"],
    scopes_supported: ["mcp:tools"],
    resource_documentation: `${origin}/llms.txt`,
  };
}

export function buildAuthorizationServerMetadata(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: [
      "none",
      "client_secret_post",
      "client_secret_basic",
    ],
    code_challenge_methods_supported: ["S256"],
    scopes_supported: ["mcp:tools"],
  };
}

export async function resolveSigningSecret(opts: {
  explicitSecret?: string;
  storage: StorageAdapter;
  kv?: KvNamespaceLike;
}): Promise<string> {
  if (opts.explicitSecret?.trim()) {
    return opts.explicitSecret.trim();
  }
  const kvKey = "sys:cookie_hmac_secret_v1";
  if (opts.kv) {
    try {
      const cached = await opts.kv.get(kvKey);
      if (cached) return cached;
    } catch {
      // Fall back to storage
    }
  }
  const secret = await opts.storage.getOrCreateSystemSecret(
    "cookie_hmac_secret_v1",
  );
  if (opts.kv) {
    try {
      await opts.kv.put(kvKey, secret);
    } catch {
      // Non-fatal
    }
  }
  return secret;
}

export function parseCookieHeader(
  cookieHeader: string | null | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(";")) {
    const eqIdx = part.indexOf("=");
    if (eqIdx <= 0) continue;
    const k = part.slice(0, eqIdx).trim();
    const v = part.slice(eqIdx + 1).trim();
    if (k) {
      try {
        out[k] = decodeURIComponent(v);
      } catch {
        out[k] = v;
      }
    }
  }
  return out;
}

export async function createSignedSessionCookie(opts: {
  user: UserRecord;
  secret: string;
  isHttps: boolean;
}): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const maxAge = 30 * 24 * 3600;
  const payloadJson = JSON.stringify({
    uid: opts.user.id,
    login: opts.user.githubLogin,
    iat: nowSec,
    exp: nowSec + maxAge,
  });
  const payloadB64 = encodeUtf8Base64Url(payloadJson);
  const sig = await signHmacSha256(`sess.v1.${payloadB64}`, opts.secret);
  const token = `v1.${payloadB64}.${sig}`;
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAge}`,
  ];
  if (opts.isHttps) attrs.push("Secure");
  return attrs.join("; ");
}

export function buildClearSessionCookie(isHttps: boolean): string {
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=0",
  ];
  if (opts.isHttpsHelper(isHttps)) attrs.push("Secure");
  return attrs.join("; ");
}

const opts = {
  isHttpsHelper: (v: boolean) => v,
};

export async function verifySignedSessionCookie(optsIn: {
  cookieHeader: string | null | undefined;
  secret: string;
  storage: StorageAdapter;
}): Promise<UserRecord | null> {
  const cookies = parseCookieHeader(optsIn.cookieHeader);
  const raw = cookies[SESSION_COOKIE_NAME];
  if (!raw) return null;
  const parts = raw.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return null;
  const payloadB64 = parts[1]!;
  const sig = parts[2]!;
  const validSig = await verifyHmacSha256(
    `sess.v1.${payloadB64}`,
    sig,
    optsIn.secret,
  );
  if (!validSig) return null;

  try {
    const parsed = JSON.parse(decodeUtf8Base64Url(payloadB64)) as {
      uid?: string;
      exp?: number;
    };
    const nowSec = Math.floor(Date.now() / 1000);
    if (!parsed.uid || typeof parsed.exp !== "number" || parsed.exp <= nowSec) {
      return null;
    }
    return await optsIn.storage.getUserById(parsed.uid);
  } catch {
    return null;
  }
}

export async function createCsrfCookieAndToken(optsIn: {
  clientId: string;
  secret: string;
  existingCookieHeader?: string | null;
  isHttps: boolean;
}): Promise<{ setCookieHeader: string; formToken: string }> {
  const existingCookies = parseCookieHeader(optsIn.existingCookieHeader);
  const existingNonce = existingCookies[CSRF_COOKIE_NAME];
  const nonce =
    existingNonce && /^[A-Za-z0-9_-]{12,64}$/.test(existingNonce)
      ? existingNonce
      : randomId("csrf");
  const sig = await signHmacSha256(
    `csrf.v1.${nonce}.${optsIn.clientId}`,
    optsIn.secret,
  );
  const attrs = [
    `${CSRF_COOKIE_NAME}=${encodeURIComponent(nonce)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=1800",
  ];
  if (optsIn.isHttps) attrs.push("Secure");
  return {
    setCookieHeader: attrs.join("; "),
    formToken: `${nonce}.${sig}`,
  };
}

export async function verifyCsrfCookieAndToken(optsIn: {
  cookieHeader: string | null | undefined;
  formToken: string;
  clientId: string;
  secret: string;
}): Promise<boolean> {
  const cookies = parseCookieHeader(optsIn.cookieHeader);
  const cookieNonce = cookies[CSRF_COOKIE_NAME];
  if (!cookieNonce || !optsIn.formToken) return false;
  const dotIdx = optsIn.formToken.indexOf(".");
  if (dotIdx <= 0) return false;
  const formNonce = optsIn.formToken.slice(0, dotIdx);
  const sig = optsIn.formToken.slice(dotIdx + 1);
  if (!constantTimeEqualStrings(cookieNonce, formNonce)) {
    return false;
  }
  return verifyHmacSha256(
    `csrf.v1.${formNonce}.${optsIn.clientId}`,
    sig,
    optsIn.secret,
  );
}

export async function handleDynamicClientRegistration(
  body: unknown,
  storage: StorageAdapter,
): Promise<{ status: number; payload: Record<string, unknown> }> {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return {
      status: 400,
      payload: {
        error: "invalid_client_metadata",
        error_description: "Expected JSON object body.",
      },
    };
  }
  const raw = body as Record<string, unknown>;
  if (!Array.isArray(raw.redirect_uris) || raw.redirect_uris.length === 0) {
    return {
      status: 400,
      payload: {
        error: "invalid_redirect_uri",
        error_description: "redirect_uris must be a non-empty array of valid URIs.",
      },
    };
  }

  const validatedUris: string[] = [];
  for (const item of raw.redirect_uris) {
    if (typeof item !== "string") {
      return {
        status: 400,
        payload: {
          error: "invalid_redirect_uri",
          error_description: "Each redirect_uri must be a string.",
        },
      };
    }
    try {
      validatedUris.push(validateRedirectUri(item));
    } catch (err) {
      return {
        status: 400,
        payload: {
          error: "invalid_redirect_uri",
          error_description:
            err instanceof Error ? err.message : "Invalid redirect_uri.",
        },
      };
    }
  }

  const clientName =
    typeof raw.client_name === "string" && raw.client_name.trim()
      ? raw.client_name.trim().slice(0, 200)
      : "MCP Client";
  const authMethod =
    typeof raw.token_endpoint_auth_method === "string" &&
    ["none", "client_secret_post", "client_secret_basic"].includes(
      raw.token_endpoint_auth_method,
    )
      ? raw.token_endpoint_auth_method
      : "none";

  const grantTypes = Array.isArray(raw.grant_types)
    ? raw.grant_types.filter((g): g is string => typeof g === "string")
    : ["authorization_code", "refresh_token"];
  const responseTypes = Array.isArray(raw.response_types)
    ? raw.response_types.filter((r): r is string => typeof r === "string")
    : ["code"];

  const clientId = randomId("apc");
  const issuedAt = Math.floor(Date.now() / 1000);
  let rawClientSecret: string | undefined;
  let clientSecretHash: string | null = null;
  if (authMethod !== "none") {
    rawClientSecret = mintOAuthClientSecret();
    clientSecretHash = await hashApiToken(rawClientSecret);
  }

  await storage.createOAuthClient({
    clientId,
    clientSecretHash,
    clientName,
    redirectUris: validatedUris,
    grantTypes:
      grantTypes.length > 0
        ? grantTypes
        : ["authorization_code", "refresh_token"],
    responseTypes: responseTypes.length > 0 ? responseTypes : ["code"],
    tokenEndpointAuthMethod: authMethod,
    scope:
      typeof raw.scope === "string" && raw.scope.trim()
        ? raw.scope.trim()
        : "mcp:tools",
    clientUri: typeof raw.client_uri === "string" ? raw.client_uri : null,
    createdAt: issuedAt,
  });

  return {
    status: 201,
    payload: {
      client_id: clientId,
      ...(rawClientSecret
        ? { client_secret: rawClientSecret, client_secret_expires_at: 0 }
        : {}),
      client_name: clientName,
      redirect_uris: validatedUris,
      grant_types:
        grantTypes.length > 0
          ? grantTypes
          : ["authorization_code", "refresh_token"],
      response_types: responseTypes.length > 0 ? responseTypes : ["code"],
      token_endpoint_auth_method: authMethod,
      client_id_issued_at: issuedAt,
    },
  };
}

export async function issueAuthorizationCode(optsIn: {
  clientId: string;
  userId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  scope?: string;
  resource?: string | null;
  storage: StorageAdapter;
}): Promise<string> {
  const rawCode = mintOAuthCode();
  const codeHash = await hashApiToken(rawCode);
  const expiresAt = new Date(Date.now() + AUTH_CODE_TTL_MS).toISOString();
  await optsIn.storage.createOAuthAuthCode({
    codeHash,
    clientId: optsIn.clientId,
    userId: optsIn.userId,
    redirectUri: optsIn.redirectUri,
    codeChallenge: optsIn.codeChallenge,
    codeChallengeMethod: optsIn.codeChallengeMethod,
    scope: optsIn.scope?.trim() || "mcp:tools",
    resource: optsIn.resource ?? null,
    expiresAt,
  });
  return rawCode;
}

function parseBasicClientAuth(
  authHeader: string | null | undefined,
): { clientId: string; clientSecret: string } | null {
  if (!authHeader || !/^Basic\s+/i.test(authHeader)) return null;
  const b64 = authHeader.replace(/^Basic\s+/i, "").trim();
  try {
    const decoded = atob(b64);
    const sep = decoded.indexOf(":");
    if (sep < 0) return null;
    return {
      clientId: decodeURIComponent(decoded.slice(0, sep)),
      clientSecret: decodeURIComponent(decoded.slice(sep + 1)),
    };
  } catch {
    return null;
  }
}

export async function handleTokenEndpoint(optsIn: {
  params: Record<string, string>;
  authHeader?: string | null;
  storage: StorageAdapter;
}): Promise<{ status: number; payload: Record<string, unknown> }> {
  const grantType = optsIn.params.grant_type ?? "";
  const basicCreds = parseBasicClientAuth(optsIn.authHeader);
  const clientId = (
    basicCreds?.clientId ||
    optsIn.params.client_id ||
    ""
  ).trim();
  const clientSecret = (
    basicCreds?.clientSecret ||
    optsIn.params.client_secret ||
    ""
  ).trim();

  if (grantType === "authorization_code") {
    const code = (optsIn.params.code ?? "").trim();
    const redirectUri = (optsIn.params.redirect_uri ?? "").trim();
    const codeVerifier = (optsIn.params.code_verifier ?? "").trim();

    if (!code || !codeVerifier || !clientId || !redirectUri) {
      return {
        status: 400,
        payload: {
          error: "invalid_request",
          error_description:
            "client_id, code, redirect_uri, and code_verifier are required.",
        },
      };
    }

    if (!/^[A-Za-z0-9._~-]{43,128}$/.test(codeVerifier)) {
      return {
        status: 400,
        payload: {
          error: "invalid_grant",
          error_description: "Invalid PKCE code_verifier format.",
        },
      };
    }

    const client = await optsIn.storage.getOAuthClient(clientId);
    if (!client) {
      return {
        status: 401,
        payload: {
          error: "invalid_client",
          error_description: "Unknown client_id.",
        },
      };
    }

    if (client.tokenEndpointAuthMethod !== "none" && client.clientSecretHash) {
      if (!clientSecret) {
        return {
          status: 401,
          payload: {
            error: "invalid_client",
            error_description: "client_secret is required for this client.",
          },
        };
      }
      const providedHash = await hashApiToken(clientSecret);
      if (!constantTimeEqualStrings(providedHash, client.clientSecretHash)) {
        return {
          status: 401,
          payload: {
            error: "invalid_client",
            error_description: "Invalid client_secret.",
          },
        };
      }
    }

    // Atomically consume the single-use authorization code
    const codeHash = await hashApiToken(code);
    const consumed = await optsIn.storage.consumeOAuthAuthCode(codeHash);
    if (!consumed) {
      return {
        status: 400,
        payload: {
          error: "invalid_grant",
          error_description:
            "Authorization code is invalid, expired, or has already been used.",
        },
      };
    }

    if (
      consumed.clientId !== client.clientId ||
      consumed.redirectUri !== redirectUri ||
      consumed.codeChallengeMethod !== "S256"
    ) {
      return {
        status: 400,
        payload: {
          error: "invalid_grant",
          error_description: "Authorization code binding mismatch.",
        },
      };
    }

    const computedChallenge = await computePkceS256Challenge(codeVerifier);
    if (!constantTimeEqualStrings(computedChallenge, consumed.codeChallenge)) {
      return {
        status: 400,
        payload: {
          error: "invalid_grant",
          error_description: "PKCE S256 verification failed.",
        },
      };
    }

    const accessToken = mintOAuthAccessToken();
    const refreshToken = mintOAuthRefreshToken();
    const accessTokenHash = await hashApiToken(accessToken);
    const refreshTokenHash = await hashApiToken(refreshToken);
    const nowMs = Date.now();
    const accessExpiresAt = new Date(
      nowMs + ACCESS_TOKEN_TTL_SECONDS * 1000,
    ).toISOString();
    const refreshExpiresAt = new Date(
      nowMs + REFRESH_TOKEN_TTL_SECONDS * 1000,
    ).toISOString();

    await optsIn.storage.createOAuthTokenPair({
      accessTokenHash,
      refreshTokenHash,
      clientId: client.clientId,
      userId: consumed.userId,
      scope: consumed.scope || "mcp:tools",
      resource: consumed.resource,
      accessExpiresAt,
      refreshExpiresAt,
    });

    return {
      status: 200,
      payload: {
        access_token: accessToken,
        token_type: "Bearer",
        expires_in: ACCESS_TOKEN_TTL_SECONDS,
        refresh_token: refreshToken,
        scope: consumed.scope || "mcp:tools",
      },
    };
  }

  if (grantType === "refresh_token") {
    const rawRefresh = (optsIn.params.refresh_token ?? "").trim();
    if (!rawRefresh) {
      return {
        status: 400,
        payload: {
          error: "invalid_request",
          error_description: "refresh_token is required.",
        },
      };
    }

    if (clientId) {
      const client = await optsIn.storage.getOAuthClient(clientId);
      if (!client) {
        return {
          status: 401,
          payload: {
            error: "invalid_client",
            error_description: "Unknown client_id.",
          },
        };
      }
      if (client.tokenEndpointAuthMethod !== "none" && client.clientSecretHash) {
        const providedHash = clientSecret
          ? await hashApiToken(clientSecret)
          : "";
        if (!constantTimeEqualStrings(providedHash, client.clientSecretHash)) {
          return {
            status: 401,
            payload: {
              error: "invalid_client",
              error_description: "Invalid client_secret.",
            },
          };
        }
      }
    }

    const oldRefreshTokenHash = await hashApiToken(rawRefresh);
    const newAccessToken = mintOAuthAccessToken();
    const newRefreshToken = mintOAuthRefreshToken();
    const newAccessTokenHash = await hashApiToken(newAccessToken);
    const newRefreshTokenHash = await hashApiToken(newRefreshToken);
    const nowMs = Date.now();
    const accessExpiresAt = new Date(
      nowMs + ACCESS_TOKEN_TTL_SECONDS * 1000,
    ).toISOString();
    const refreshExpiresAt = new Date(
      nowMs + REFRESH_TOKEN_TTL_SECONDS * 1000,
    ).toISOString();

    let rotated;
    try {
      rotated = await optsIn.storage.rotateOAuthRefreshToken({
        clientId: clientId || undefined, oldRefreshTokenHash, newAccessTokenHash, newRefreshTokenHash,
        accessExpiresAt, refreshExpiresAt,
      });
    } catch {
      return { status: 503, payload: { error: "temporarily_unavailable", error_description: "Token storage is unavailable." } };
    }

    if (!rotated || (clientId && rotated.clientId !== clientId)) {
      return {
        status: 400,
        payload: {
          error: "invalid_grant",
          error_description: "Invalid, expired, or already-rotated refresh_token.",
        },
      };
    }

    return {
      status: 200,
      payload: {
        access_token: newAccessToken,
        token_type: "Bearer",
        expires_in: ACCESS_TOKEN_TTL_SECONDS,
        refresh_token: newRefreshToken,
        scope: rotated.scope || "mcp:tools",
      },
    };
  }

  return {
    status: 400,
    payload: {
      error: "unsupported_grant_type",
      error_description:
        "Supported grant_types: authorization_code, refresh_token.",
    },
  };
}
