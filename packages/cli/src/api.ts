import type { SyncPayload } from "./types.js";

export interface AuthGithubResponse {
  token: string;
  user: {
    githubId: number;
    githubLogin: string;
    displayName?: string | null;
    avatarUrl?: string | null;
  };
}

export interface DeviceStartResponse {
  configured: boolean;
  message?: string;
  deviceCode?: string;
  userCode?: string;
  verificationUri?: string;
  expiresIn?: number;
  interval?: number;
}

export interface DevicePollResponse {
  status: "pending" | "slow_down" | "authorized" | "expired" | "denied";
  token?: string;
  user?: {
    githubId: number;
    githubLogin: string;
    displayName?: string | null;
    avatarUrl?: string | null;
  };
  message?: string;
}

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  const text = await res.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}: ${text.slice(0, 240)}`);
      }
    }
  }
  if (!res.ok) {
    const errMsg =
      (typeof data.error === "string" && data.error) ||
      (typeof data.message === "string" && data.message) ||
      `HTTP ${res.status} ${res.statusText}`;
    throw new Error(errMsg);
  }
  return data as unknown as T;
}

export async function loginWithGithubToken(
  baseUrl: string,
  githubToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<AuthGithubResponse> {
  const res = await fetchImpl(`${baseUrl.replace(/\/+$/, "")}/api/v1/auth/github`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ githubToken }),
  });
  return parseJsonOrThrow<AuthGithubResponse>(res);
}

export async function startDeviceFlow(
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<DeviceStartResponse> {
  const res = await fetchImpl(
    `${baseUrl.replace(/\/+$/, "")}/api/v1/auth/device/start`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    },
  );
  if (res.status === 501 || res.status === 400) {
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (body.configured === false) {
      return {
        configured: false,
        message: typeof body.error === "string" ? body.error : undefined,
      };
    }
  }
  return parseJsonOrThrow<DeviceStartResponse>(res);
}

export async function pollDeviceFlow(
  baseUrl: string,
  deviceCode: string,
  fetchImpl: typeof fetch = fetch,
): Promise<DevicePollResponse> {
  const res = await fetchImpl(
    `${baseUrl.replace(/\/+$/, "")}/api/v1/auth/device/poll`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deviceCode }),
    },
  );
  return parseJsonOrThrow<DevicePollResponse>(res);
}

export async function postSyncPayload(
  baseUrl: string,
  token: string,
  payload: SyncPayload,
  fetchImpl: typeof fetch = fetch,
): Promise<{
  ok: boolean;
  repo: string;
  branch: string;
  sessionsSynced: number;
  updatedAt: string;
}> {
  const res = await fetchImpl(`${baseUrl.replace(/\/+$/, "")}/api/v1/sync`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow(res);
}

export async function callMcpTool(
  baseUrl: string,
  token: string,
  toolName: string,
  toolArgs: Record<string, unknown>,
  fetchImpl: typeof fetch = fetch,
): Promise<{
  text: string;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}> {
  const res = await fetchImpl(`${baseUrl.replace(/\/+$/, "")}/mcp`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: Date.now(),
      method: "tools/call",
      params: {
        name: toolName,
        arguments: toolArgs,
      },
    }),
  });

  const rpc = await parseJsonOrThrow<{
    result?: {
      content?: Array<{ type: string; text?: string }>;
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
    };
    error?: { code: number; message: string };
  }>(res);

  if (rpc.error) {
    throw new Error(rpc.error.message || `MCP error ${rpc.error.code}`);
  }

  const text =
    rpc.result?.content
      ?.filter((c) => c.type === "text" && typeof c.text === "string")
      .map((c) => c.text)
      .join("\n") ?? "";

  return {
    text,
    structuredContent: rpc.result?.structuredContent,
    isError: rpc.result?.isError,
  };
}
