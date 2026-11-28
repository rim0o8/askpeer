import {
  decryptSecret,
  encryptSecret,
  hashApiToken,
  mintApiToken,
} from "./crypto.js";
import {
  normalizeRepoSlug,
  type StorageAdapter,
  type UserRecord,
} from "./storage.js";

export interface GithubUserProfile {
  id: number;
  login: string;
  name: string | null;
  avatar_url: string | null;
}

/**
 * Minimal Cloudflare Workers KVNamespace-compatible interface for optional edge caching.
 */
export interface KvNamespaceLike {
  get(key: string): Promise<string | null>;
  put(
    key: string,
    value: string,
    options?: { expirationTtl?: number },
  ): Promise<unknown>;
  delete?(key: string): Promise<unknown>;
}

export const DEFAULT_CANONICAL_BASE_URL = "https://askpeer.dev";

function githubHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "User-Agent": "askpeer/0.2.0",
    "X-GitHub-Api-Version": "2022-11-28",
  };
}

const defaultSafeFetch: typeof fetch = (...args) => globalThis.fetch(...args);

function resolveSafeFetch(custom?: typeof fetch): typeof fetch {
  return custom ? (...args) => custom(...args) : defaultSafeFetch;
}

export async function fetchGithubUser(
  githubToken: string,
  fetchImpl?: typeof fetch,
): Promise<GithubUserProfile> {
  const doFetch = resolveSafeFetch(fetchImpl);
  const res = await doFetch("https://api.github.com/user", {
    method: "GET",
    headers: githubHeaders(githubToken),
  });

  if (!res.ok) {
    throw new Error(`Invalid GitHub token (GitHub API HTTP ${res.status}).`);
  }

  const data = (await res.json()) as Record<string, unknown>;
  if (typeof data.id !== "number" || typeof data.login !== "string") {
    throw new Error("Unexpected response from GitHub /user API.");
  }

  return {
    id: data.id,
    login: data.login,
    name: typeof data.name === "string" ? data.name : null,
    avatar_url: typeof data.avatar_url === "string" ? data.avatar_url : null,
  };
}

export async function exchangeGithubTokenForApiToken(opts: {
  githubToken: string;
  storage: StorageAdapter;
  encryptionKey?: string;
  requireExplicitKey?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<{ token: string; user: UserRecord }> {
  const ghUser = await fetchGithubUser(opts.githubToken, opts.fetchImpl);
  const encryptedGithubToken = await encryptSecret(
    opts.githubToken,
    opts.encryptionKey,
    opts.requireExplicitKey,
  );

  const user = await opts.storage.upsertUser({
    githubId: ghUser.id,
    githubLogin: ghUser.login,
    displayName: ghUser.name,
    avatarUrl: ghUser.avatar_url,
    encryptedGithubToken,
  });

  const rawApiToken = mintApiToken();
  const tokenHash = await hashApiToken(rawApiToken);
  await opts.storage.createApiToken(tokenHash, user.id);

  return { token: rawApiToken, user };
}

export async function authenticateRequest(
  request: Request,
  storage: StorageAdapter,
): Promise<UserRecord | null> {
  const authHeader = request.headers.get("authorization") ?? "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match?.[1]) return null;
  const rawToken = match[1].trim();
  if (!rawToken) return null;
  const tokenHash = await hashApiToken(rawToken);
  const oauthUser = await storage.getUserByAccessTokenHash(tokenHash);
  if (oauthUser) return oauthUser;
  return storage.getUserByTokenHash(tokenHash);
}

const REPO_SLUG_REGEX = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/;

export function validateRepoSlug(repo: string): {
  owner: string;
  name: string;
  normalized: string;
} {
  const cleaned = repo.trim().replace(/^\/+|\/+$/g, "").replace(/\.git$/i, "");
  const m = cleaned.match(REPO_SLUG_REGEX);
  if (!m?.[1] || !m[2]) {
    throw new Error(`Invalid repository slug "${repo}". Expected "owner/repo".`);
  }
  return {
    owner: m[1],
    name: m[2],
    normalized: normalizeRepoSlug(cleaned),
  };
}

export async function verifyRepoAccess(opts: {
  user: UserRecord;
  repo: string;
  storage: StorageAdapter;
  kv?: KvNamespaceLike;
  encryptionKey?: string;
  requireExplicitKey?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<boolean> {
  if (!opts.user.encryptedGithubToken) {
    return false;
  }
  const { owner, name, normalized } = validateRepoSlug(opts.repo);
  const doFetch = resolveSafeFetch(opts.fetchImpl);
  const kvKey = `gh_access:${opts.user.id}:${normalized}`;

  if (opts.kv) {
    try {
      const kvVal = await opts.kv.get(kvKey);
      if (kvVal === "1") return true;
      if (kvVal === "0") return false;
    } catch {
      // Fall through to storage / GitHub check if KV read fails transiently
    }
  }

  const cached = await opts.storage.getRepoAccessCache(opts.user.id, normalized);
  if (cached) {
    return cached.allowed;
  }

  let githubToken: string;
  try {
    githubToken = await decryptSecret(
      opts.user.encryptedGithubToken,
      opts.encryptionKey,
      opts.requireExplicitKey,
    );
  } catch {
    return false;
  }

  const repoRes = await doFetch(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`,
    {
      method: "GET",
      headers: githubHeaders(githubToken),
    },
  );

  if (repoRes.status >= 500) {
    return false;
  }

  let allowed = false;

  if (repoRes.status === 200) {
    const repoData = (await repoRes.json()) as {
      private?: boolean;
      permissions?: {
        pull?: boolean;
        push?: boolean;
        maintain?: boolean;
        admin?: boolean;
        triage?: boolean;
      };
    };

    const perms = repoData.permissions ?? {};
    if (repoData.private === true) {
      allowed = perms.pull === true;
    } else {
      // Public repo: require collaborator/maintainer access so random public users
      // cannot read a maintainer's private coding sessions!
      if (
        perms.push === true ||
        perms.maintain === true ||
        perms.admin === true ||
        perms.triage === true
      ) {
        allowed = true;
      } else {
        const collabRes = await doFetch(
          `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/collaborators/${encodeURIComponent(opts.user.githubLogin)}`,
          {
            method: "GET",
            headers: githubHeaders(githubToken),
          },
        );
        allowed = collabRes.status === 204;
      }
    }
  }

  const expiresAt = new Date(Date.now() + 5 * 60 * 1000);
  if (opts.kv) {
    try {
      await opts.kv.put(kvKey, allowed ? "1" : "0", { expirationTtl: 300 });
    } catch {
      // Non-fatal if KV write fails transiently
    }
  }
  await opts.storage.setRepoAccessCache(
    opts.user.id,
    normalized,
    allowed,
    expiresAt,
  );
  return allowed;
}

export function resolveDynamicOrigin(
  request: Request,
  fallbackBaseUrl?: string,
): string {
  const forwardedProto = request.headers
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim();
  const forwardedHost =
    request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() ||
    request.headers.get("host")?.trim();
  if (forwardedHost) {
    let urlProto = "";
    try {
      urlProto = new URL(request.url).protocol.replace(/:$/, "");
    } catch {
      urlProto = "";
    }
    const proto =
      forwardedProto ||
      urlProto ||
      (forwardedHost.startsWith("localhost") ||
      forwardedHost.startsWith("127.0.0.1") ||
      forwardedHost.startsWith("[::1]")
        ? "http"
        : "https");
    return `${proto}://${forwardedHost}`.replace(/\/+$/, "");
  }
  try {
    const parsed = new URL(request.url);
    if (parsed.origin && parsed.origin !== "null") {
      return parsed.origin.replace(/\/+$/, "");
    }
  } catch {
    // ignore
  }
  return (fallbackBaseUrl?.trim() || DEFAULT_CANONICAL_BASE_URL).replace(
    /\/+$/,
    "",
  );
}

export function resolveRequestOrigin(
  request: Request,
  configuredBaseUrl?: string,
): string {
  const trimmed = configuredBaseUrl?.trim();
  if (trimmed) {
    return trimmed.replace(/\/+$/, "");
  }
  return resolveDynamicOrigin(request);
}
