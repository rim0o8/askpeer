import { hashApiToken, normalizePairingCode } from "./crypto.js";
import {
  validateRepoSlug,
  verifyRepoAccess,
  type KvNamespaceLike,
} from "./github.js";
import { runMultiPeerQuery, type LlmProvider } from "./llm.js";
import {
  PeerRoomClient,
  type DurableObjectNamespaceLike,
} from "./peer-room-do.js";
import { textLimitError, redactServerText } from "./redact.js";
import {
  canonicalCheckpointPayload,
  normalizeRepoSlug,
  type DecisionMemoryRecord,
  type McpSessionRecord,
  type PeerCheckpointRecord,
  type PeerSessionMemberRecord,
  type PeerSessionRecord,
  type PeerSnapshotRecord,
  type SnapshotSessionItem,
  type StorageAdapter,
  type UserRecord,
} from "./storage.js";

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export const ONLINE_WINDOW_MS = 5 * 60 * 1000;

export function isUserOnline(lastSeenAt?: string | null): boolean {
  if (!lastSeenAt) return false;
  const ts = Date.parse(lastSeenAt);
  if (Number.isNaN(ts)) return false;
  return Date.now() - ts <= ONLINE_WINDOW_MS;
}

export const MCP_PROACTIVE_INSTRUCTIONS = [
  "askpeer v0.2 — Ask your teammate's coding agent in ~2 seconds without interrupting them (Zero-CLI Remote MCP).",
  "1. Pair in 10 seconds (`session`): Call `session(action: \"create\", name?: \"...\")` to start a Peer Room and get a 6-digit invite code (e.g. `482-910`), or `session(action: \"join\", code: \"482-910\")` to join your teammate's Room. That Room automatically becomes your active default session.",
  "2. Proactively publish context (`share`): Whenever you make architectural decisions, agree on an API/schema plan, or edit key files, call `share(summary, decisions?, open_questions?, files?, branch?, title?)` so teammates' agents can answer from your latest context immediately — no CLI required (secrets are scrubbed server-side).",
  "3. Check teammates & ask (`peers`, `ask`): Call `peers()` to see active Room members, online status, and latest checkpoints. In a 2-person Room, simply call `ask(question: \"...\")` — `session_id`, `repo`, and `to` are all optional and auto-target the other peer! Use `to: \"@all\"` in 3+ peer rooms, or pass `repo: \"owner/repo\"` for GitHub collaborator rooms.",
  "4. Watch for Inbox Notices (`inbox`): Whenever a tool response includes `[Notice: You have N pending peer question(s) in askpeer inbox]`, call `inbox(action: \"list\")` to surface the question to your user and record their answer via `inbox(action: \"reply\", question_id, answer)` so future `ask` calls resolve automatically from Decision Memory.",
].join("\n");

export const MCP_TOOLS_DEFINITION = [
  {
    name: "session",
    description:
      "Create, join (via 6-digit pairing code like '482-910'), inspect, list, or leave a Server-Side Peer Session Room. Joining or creating a Room sets it as your active default session for `share`, `peers`, `ask`, and `inbox`.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["create", "join", "status", "list", "leave"],
          description:
            "'create' a new Room (returns 6-digit code), 'join' by 6-digit code or session_id, 'status' of active Room, 'list' your Rooms, or 'leave' a Room.",
        },
        code: {
          type: "string",
          description:
            "6-digit pairing code (e.g. '482-910' or '482910') when action is 'join' (or optional filter for 'status'/'leave').",
        },
        name: {
          type: "string",
          description:
            "Optional Room name when action is 'create' (e.g. 'API v2 Sync').",
        },
        session_id: {
          type: "string",
          description:
            "Optional explicit Room session_id (`ses_...`) for 'join', 'status', or 'leave'.",
        },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
  {
    name: "share",
    description:
      "Publish a server-side context checkpoint (summary, architectural decisions, open questions, touched files, branch) to your active Peer Session Room (or GitHub owner/repo) with automatic server-side secret scrubbing — zero CLI required.",
    inputSchema: {
      type: "object",
      properties: {
        idempotency_key: {
          type: "string", minLength: 1, maxLength: 128,
          description: "Optional room operation key. Defaults to the scrubbed payload. Reuse with different content is rejected.",
        },
        summary: {
          type: "string",
          description:
            "Concise summary of current work, interface changes, or technical context for teammates' agents.",
        },
        decisions: {
          type: "array",
          items: { type: "string" },
          description:
            "Concrete architectural, schema, API, or implementation decisions made.",
        },
        open_questions: {
          type: "array",
          items: { type: "string" },
          description: "Unresolved questions or items not yet decided.",
        },
        files: {
          type: "array",
          items: { type: "string" },
          description: "Key file paths currently being modified.",
        },
        branch: {
          type: "string",
          description: "Current git branch or task stream name (optional).",
        },
        title: {
          type: "string",
          description: "Short checkpoint title (optional).",
        },
        session_id: {
          type: "string",
          description:
            "Optional Room session_id (defaults to your active Peer Session Room).",
        },
        repo: {
          type: "string",
          description:
            "Optional GitHub repository slug ('owner/repo') when sharing to a GitHub collaborator room.",
        },
      },
      required: ["summary"],
      additionalProperties: false,
    },
  },
  {
    name: "peers",
    description:
      "List peers in your active Peer Session Room (or on a shared GitHub `owner/repo`), including `@handle`, online status, `last_seen_at`, active branch, touched files, and latest `share` / `sync` summary.",
    inputSchema: {
      type: "object",
      properties: {
        session_id: {
          type: "string",
          description:
            "Optional Room session_id (defaults to your active Peer Session Room when both session_id and repo are omitted).",
        },
        repo: {
          type: "string",
          description:
            "Optional GitHub repository slug in owner/repo format (e.g. 'acme/backend').",
        },
      },
      required: [],
      additionalProperties: false,
    },
  },
  {
    name: "ask",
    description:
      "Ask a teammate's coding agent twin (or the active Room) a question grounded strictly in `share` checkpoints, CLI `sync` sessions, and Decision Memories. In a 2-person Room, omit `to`, `session_id`, and `repo` to auto-target your peer! Returns cited answers in ~2s or queues an async inbox question (`needs_human: true`) when genuinely undecided.",
    inputSchema: {
      type: "object",
      properties: {
        question: {
          type: "string",
          description:
            "Specific technical or coordination question for your teammate's agent.",
        },
        to: {
          type: "string",
          description:
            "Optional `@handle` to ask, or `'@all'` to query all peers in the Room. Omit in a 2-person Room to auto-target your peer.",
        },
        session_id: {
          type: "string",
          description:
            "Optional Room session_id (defaults to your active Peer Session Room).",
        },
        repo: {
          type: "string",
          description:
            "Optional GitHub repository slug in owner/repo format.",
        },
      },
      required: ["question"],
      additionalProperties: false,
    },
  },
  {
    name: "inbox",
    description:
      "List async questions escalated to you by teammates' agents, or reply to a `question_id` (saving your scrubbed answer into durable Decision Memory so future `ask` calls resolve immediately).",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["list", "reply"],
          description:
            "'list' to view pending/recent inbox questions; 'reply' to answer one.",
        },
        question_id: {
          type: "string",
          description:
            "ID of the inbox question to answer (required when action is 'reply').",
        },
        id: {
          type: "string",
          description: "Alias for `question_id`.",
        },
        answer: {
          type: "string",
          description:
            "Your answer to record and share (required when action is 'reply').",
        },
        session_id: {
          type: "string",
          description: "Optional Room session_id filter for 'list'.",
        },
        repo: {
          type: "string",
          description: "Optional GitHub owner/repo filter for 'list'.",
        },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
] as const;

const SUPPORTED_PROTOCOLS = new Set([
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
]);

function rpcResult(id: string | number | null, result: unknown): JsonRpcResponse {
  return { jsonrpc: "2.0", id, result };
}

function rpcError(
  id: string | number | null,
  code: number,
  message: string,
  data?: unknown,
): JsonRpcResponse {
  return {
    jsonrpc: "2.0",
    id,
    error: data !== undefined ? { code, message, data } : { code, message },
  };
}

interface RawToolOutcome {
  text: string;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

function buildToolResponsePayload(
  outcome: RawToolOutcome,
  pendingInboxCount: number,
): Record<string, unknown> {
  const noticeSuffix =
    pendingInboxCount > 0
      ? `\n\n[Notice: You have ${pendingInboxCount} pending peer question(s) in askpeer inbox]`
      : "";
  const finalText = `${outcome.text}${noticeSuffix}`;
  const structured = outcome.structuredContent
    ? {
        ...outcome.structuredContent,
        pending_inbox_count: pendingInboxCount,
      }
    : undefined;

  return {
    content: [{ type: "text", text: finalText }],
    ...(structured ? { structuredContent: structured } : {}),
    _meta: { pending_inbox_count: pendingInboxCount },
    ...(outcome.isError ? { isError: true } : {}),
  };
}

export interface McpRuntimeContext {
  caller: UserRecord;
  baseUrl: string;
  storage: StorageAdapter;
  peerRoomNamespace: DurableObjectNamespaceLike;
  mcpSession?: McpSessionRecord | null;
  onInitializeSession?: (info: {
    protocolVersion: string;
    clientInfo: Record<string, unknown> | null;
  }) => Promise<void>;
  kv?: KvNamespaceLike;
  llm: LlmProvider;
  encryptionKey?: string;
  requireExplicitKey?: boolean;
  githubFetch?: typeof fetch;
}

async function resolveActiveRoom(
  ctx: McpRuntimeContext,
  explicitSessionId?: string,
  explicitCode?: string,
): Promise<PeerSessionRecord | null> {
  if (explicitSessionId?.trim()) {
    const clean = explicitSessionId.trim();
    const byId = await ctx.storage.getPeerSessionById(clean);
    if (byId) return byId;
    return ctx.storage.getPeerSessionByCode(clean);
  }
  if (explicitCode?.trim()) {
    return ctx.storage.getPeerSessionByCode(explicitCode.trim());
  }
  const candidateIds = [
    ctx.mcpSession?.activeSessionId,
    ctx.caller.activeSessionId,
  ].filter((v): v is string => Boolean(v));

  for (const sid of candidateIds) {
    const room = await ctx.storage.getPeerSessionById(sid);
    if (!room) continue;
    const members = await ctx.storage.listPeerSessionMembers(room.id);
    if (members.some((m) => m.userId === ctx.caller.id)) {
      return room;
    }
  }

  // Refresh user record in case activeSessionId was updated on another connection
  const freshCaller = await ctx.storage.getUserById(ctx.caller.id);
  if (freshCaller?.activeSessionId) {
    const room = await ctx.storage.getPeerSessionById(
      freshCaller.activeSessionId,
    );
    if (room) {
      const members = await ctx.storage.listPeerSessionMembers(room.id);
      if (members.some((m) => m.userId === ctx.caller.id)) {
        return room;
      }
    }
  }

  return null;
}

async function setCallerActiveRoomEverywhere(
  ctx: McpRuntimeContext,
  roomId: string | null,
): Promise<void> {
  ctx.caller.activeSessionId = roomId;
  await ctx.storage.setUserActiveSession(ctx.caller.id, roomId);
  if (ctx.mcpSession) {
    ctx.mcpSession.activeSessionId = roomId;
    await ctx.storage.setMcpSessionActiveRoom(
      ctx.mcpSession.id,
      ctx.caller.id,
      roomId,
    );
  }
}

function noActiveRoomGuide(baseUrl: string): RawToolOutcome {
  const text = [
    "No active Peer Session Room is selected.",
    "- Start a new Room (returns a 6-digit pairing code): `session(action: \"create\", name: \"Architecture Sync\")`",
    "- Join a teammate's Room by 6-digit code: `session(action: \"join\", code: \"482-910\")`",
    `- Or pass \`repo: "owner/repo"\` for GitHub collaborator rooms (${baseUrl}/llms.txt).`,
  ].join("\n");
  return {
    text,
    structuredContent: {
      active_session: null,
      guide: "Call session(action: 'create') or session(action: 'join', code: '...')",
    },
  };
}

function checkpointsToSnapshot(opts: {
  userId: string;
  handle: string;
  displayName: string | null;
  scopeLabel: string;
  checkpoints: PeerCheckpointRecord[];
}): { snapshot: PeerSnapshotRecord; openQuestions: string[] } {
  const latest = opts.checkpoints[0];
  const allFiles = [
    ...new Set(opts.checkpoints.flatMap((c) => c.files)),
  ].slice(0, 50);
  const openQuestions = [
    ...new Set(opts.checkpoints.flatMap((c) => c.openQuestions)),
  ];
  const sessions: SnapshotSessionItem[] = opts.checkpoints
    .slice(0, 15)
    .map((cp) => ({
      sessionId: cp.id,
      harness: "askpeer-share",
      timestamp: cp.createdAt,
      branch: cp.branch,
      title: cp.title,
      activeGoal: cp.summary,
      decisions: cp.decisions,
      approachesRejected: [],
      touchedFiles: cp.files,
      excerpts: [
        {
          role: "assistant" as const,
          text: [
            cp.summary,
            cp.decisions.length > 0
              ? `Decisions: ${cp.decisions.join("; ")}`
              : "",
          ]
            .filter(Boolean)
            .join("\n"),
          timestamp: cp.createdAt,
        },
      ],
    }));

  return {
    snapshot: {
      userId: opts.userId,
      githubLogin: opts.handle,
      displayName: opts.displayName,
      avatarUrl: null,
      repo: opts.scopeLabel,
      branch: latest?.branch || "main",
      touchedFiles: allFiles,
      latestTitle: latest?.title || "Joined peer session",
      gitStatus: [],
      recentCommits: [],
      sessions,
      updatedAt: latest?.updatedAt || new Date().toISOString(),
    },
    openQuestions,
  };
}

export async function handleMcpRpcMessage(
  msg: JsonRpcRequest,
  ctx: McpRuntimeContext,
): Promise<JsonRpcResponse | null> {
  const isNotification = msg.id === undefined;
  const reqId = msg.id ?? null;

  if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    return rpcError(reqId, -32600, "Invalid JSON-RPC 2.0 request.");
  }

  if (
    msg.method === "notifications/initialized" ||
    msg.method.startsWith("notifications/") ||
    isNotification
  ) {
    return null;
  }

  if (msg.method === "initialize") {
    const requestedVersion =
      typeof msg.params?.protocolVersion === "string"
        ? msg.params.protocolVersion
        : "2025-03-26";
    const negotiatedVersion = SUPPORTED_PROTOCOLS.has(requestedVersion)
      ? requestedVersion
      : "2025-03-26";

    const clientInfo =
      msg.params?.clientInfo && typeof msg.params.clientInfo === "object"
        ? (msg.params.clientInfo as Record<string, unknown>)
        : null;

    if (ctx.onInitializeSession) {
      await ctx.onInitializeSession({
        protocolVersion: negotiatedVersion,
        clientInfo,
      });
    }

    return rpcResult(reqId, {
      protocolVersion: negotiatedVersion,
      capabilities: {
        tools: {
          listChanged: false,
        },
      },
      serverInfo: {
        name: "askpeer",
        version: "0.2.0",
      },
      instructions: MCP_PROACTIVE_INSTRUCTIONS,
    });
  }

  if (msg.method === "ping") {
    return rpcResult(reqId, {});
  }

  if (msg.method === "tools/list") {
    return rpcResult(reqId, {
      tools: MCP_TOOLS_DEFINITION,
    });
  }

  if (msg.method === "tools/call") {
    const params = msg.params ?? {};
    const toolName = typeof params.name === "string" ? params.name : "";
    const args =
      params.arguments && typeof params.arguments === "object"
        ? (params.arguments as Record<string, unknown>)
        : {};

    const fieldLimitError = textLimitError(args);
    if (fieldLimitError) return rpcError(reqId, -32602, fieldLimitError);

    const finalize = async (outcome: RawToolOutcome): Promise<JsonRpcResponse> => {
      const currentActiveId =
        ctx.mcpSession?.activeSessionId ?? ctx.caller.activeSessionId ?? null;
      const pendingCount = await ctx.storage.countPendingInboxForUser({
        userId: ctx.caller.id,
        activeSessionId: currentActiveId,
      });
      return rpcResult(
        reqId,
        buildToolResponsePayload(outcome, pendingCount),
      );
    };

    try {
      // Touch live presence in active room DO if caller has one
      const initialActiveId =
        ctx.mcpSession?.activeSessionId ?? ctx.caller.activeSessionId ?? null;
      if (initialActiveId) {
        const doClient = new PeerRoomClient(
          ctx.peerRoomNamespace,
          initialActiveId,
        );
        await doClient.heartbeat(ctx.caller.id).catch(() => {});
      }

      // =========================================================================
      // TOOL 1: session
      // =========================================================================
      if (toolName === "session") {
        const action = typeof args.action === "string" ? args.action.trim() : "";
        const rawCode = typeof args.code === "string" ? args.code.trim() : "";
        const rawName = typeof args.name === "string" ? args.name.trim() : "";
        const rawSessionId =
          typeof args.session_id === "string" ? args.session_id.trim() : "";

        if (action === "create") {
          const cleanName = redactServerText(rawName || "Peer Session").slice(
            0,
            120,
          );
          const room = await ctx.storage.createPeerSession({
            creatorUserId: ctx.caller.id,
            name: cleanName,
          });
          await setCallerActiveRoomEverywhere(ctx, room.id);

          const doClient = new PeerRoomClient(ctx.peerRoomNamespace, room.id);
          await doClient.init({
            sessionId: room.id,
            code: room.code,
            name: room.name,
            creator: {
              userId: ctx.caller.id,
              handle: ctx.caller.githubLogin,
              displayName: ctx.caller.displayName,
            },
            now: room.createdAt,
          });

          const joinUrl = `${ctx.baseUrl}/join/${room.code}`;
          const text = [
            `Created Peer Session "${room.name}" [ACTIVE]`,
            `- Pairing Code: ${room.code}`,
            `- Session ID: ${room.id}`,
            `- Share URL: ${joinUrl}`,
            ``,
            `Send to your teammate:`,
            `  1. Connect MCP: ${ctx.baseUrl}/mcp (or open ${joinUrl})`,
            `  2. Tell their coding agent: "Join askpeer session ${room.code}"`,
          ].join("\n");

          return finalize({
            text,
            structuredContent: {
              action: "create",
              session_id: room.id,
              code: room.code,
              name: room.name,
              join_url: joinUrl,
              active: true,
              members: [
                {
                  handle: ctx.caller.githubLogin,
                  display_name: ctx.caller.displayName,
                  role: "owner",
                  online: true,
                },
              ],
            },
          });
        }

        if (action === "join") {
          if (!rawCode && !rawSessionId) {
            return finalize({
              text: "Missing `code` (e.g. '482-910') or `session_id` to join.",
              isError: true,
            });
          }

          let targetRoom: PeerSessionRecord | null = null;
          if (rawCode) {
            targetRoom = await ctx.storage.getPeerSessionByCode(rawCode);
          } else if (rawSessionId) {
            targetRoom =
              (await ctx.storage.getPeerSessionById(rawSessionId)) ??
              (await ctx.storage.getPeerSessionByCode(rawSessionId));
          }

          if (!targetRoom) {
            const label = rawCode ? normalizePairingCode(rawCode) : rawSessionId;
            return finalize({
              text: `Peer session "${label}" was not found or is no longer active. Verify the 6-digit code with your teammate or call \`session(action: "create")\`.`,
              structuredContent: { error: "session_not_found", query: label },
              isError: true,
            });
          }

          await ctx.storage.joinPeerSession(targetRoom.id, ctx.caller.id);
          await setCallerActiveRoomEverywhere(ctx, targetRoom.id);

          const doClient = new PeerRoomClient(
            ctx.peerRoomNamespace,
            targetRoom.id,
          );
          await doClient.join({
            userId: ctx.caller.id,
            handle: ctx.caller.githubLogin,
            displayName: ctx.caller.displayName,
          });

          const members = await ctx.storage.listPeerSessionMembers(targetRoom.id);
          const joinUrl = `${ctx.baseUrl}/join/${targetRoom.code}`;
          const formattedMembers = members.map((m) => ({
            handle: m.handle,
            display_name: m.displayName,
            role: m.role,
            online: isUserOnline(m.lastSeenAt),
            last_seen_at: m.lastSeenAt,
          }));

          const text = [
            `Joined Peer Session "${targetRoom.name}" (${targetRoom.code}) [ACTIVE]`,
            `- Session ID: ${targetRoom.id}`,
            `- Share URL: ${joinUrl}`,
            `- Members (${formattedMembers.length}): ${formattedMembers.map((m) => `@${m.handle}${m.online ? " (online)" : ""}`).join(", ")}`,
          ].join("\n");

          return finalize({
            text,
            structuredContent: {
              action: "join",
              session_id: targetRoom.id,
              code: targetRoom.code,
              name: targetRoom.name,
              join_url: joinUrl,
              active: true,
              members: formattedMembers,
            },
          });
        }

        if (action === "status") {
          const room = await resolveActiveRoom(ctx, rawSessionId, rawCode);
          if (!room) {
            return finalize(noActiveRoomGuide(ctx.baseUrl));
          }

          const members = await ctx.storage.listPeerSessionMembers(room.id);
          if (!members.some((m) => m.userId === ctx.caller.id)) {
            return finalize({
              text: `Access denied: @${ctx.caller.githubLogin} is not a member of session ${room.code}.`,
              isError: true,
            });
          }

          const doClient = new PeerRoomClient(ctx.peerRoomNamespace, room.id);
          const doState = await doClient.getState();
          const d1Checkpoints = await ctx.storage.listPeerCheckpointsForSession(
            room.id,
          );
          const checkpointCount = Math.max(
            doState.checkpoints.length,
            d1Checkpoints.length,
          );
          const pendingInboxCount = await ctx.storage.countPendingInboxForUser({
            userId: ctx.caller.id,
            activeSessionId: room.id,
          });
          const joinUrl = `${ctx.baseUrl}/join/${room.code}`;
          const formattedMembers = members.map((m) => ({
            handle: m.handle,
            display_name: m.displayName,
            role: m.role,
            online: isUserOnline(m.lastSeenAt),
            last_seen_at: m.lastSeenAt,
          }));

          const text = [
            `Active Peer Session: "${room.name}" (${room.code})`,
            `- Session ID: ${room.id}`,
            `- Join URL: ${joinUrl}`,
            `- Shared Checkpoints: ${checkpointCount}`,
            `- Pending Inbox Questions for @${ctx.caller.githubLogin}: ${pendingInboxCount}`,
            `- Members (${formattedMembers.length}):`,
            ...formattedMembers.map(
              (m) =>
                `  - @${m.handle} [${m.online ? "online" : "offline"}] (last active ${m.last_seen_at})`,
            ),
          ].join("\n");

          return finalize({
            text,
            structuredContent: {
              action: "status",
              session_id: room.id,
              code: room.code,
              name: room.name,
              join_url: joinUrl,
              checkpoint_count: checkpointCount,
              members: formattedMembers,
            },
          });
        }

        if (action === "list") {
          const rooms = await ctx.storage.listUserPeerSessions(ctx.caller.id);
          const activeId =
            ctx.mcpSession?.activeSessionId ??
            ctx.caller.activeSessionId ??
            null;

          if (rooms.length === 0) {
            return finalize({
              text: `You are not in any active Peer Sessions yet. Call \`session(action: "create")\` or \`session(action: "join", code: "...")\`.`,
              structuredContent: { action: "list", sessions: [] },
            });
          }

          const items = rooms.map((r) => ({
            session_id: r.id,
            code: r.code,
            name: r.name,
            role: r.role,
            member_count: r.memberCount,
            join_url: `${ctx.baseUrl}/join/${r.code}`,
            active: r.id === activeId || r.isActive,
          }));

          const text = [
            `Peer Sessions for @${ctx.caller.githubLogin} (${items.length}):`,
            ...items.map(
              (s) =>
                `- ${s.active ? "[ACTIVE] " : ""}"${s.name}" | code=${s.code} | id=${s.session_id} | members=${s.member_count} | ${s.join_url}`,
            ),
          ].join("\n");

          return finalize({
            text,
            structuredContent: { action: "list", sessions: items },
          });
        }

        if (action === "leave") {
          const room = await resolveActiveRoom(ctx, rawSessionId, rawCode);
          if (!room) {
            return finalize({
              text: "No active Peer Session to leave.",
              structuredContent: { action: "leave", left: false },
            });
          }

          const { remainingMembers, nextActiveSessionId } =
            await ctx.storage.leavePeerSession(room.id, ctx.caller.id);
          await setCallerActiveRoomEverywhere(ctx, nextActiveSessionId);

          const doClient = new PeerRoomClient(ctx.peerRoomNamespace, room.id);
          await doClient.leave(ctx.caller.id);

          const text = nextActiveSessionId
            ? `Left Peer Session "${room.name}" (${room.code}). Active session switched to ${nextActiveSessionId}.`
            : `Left Peer Session "${room.name}" (${room.code}). You currently have no active Peer Session.`;

          return finalize({
            text,
            structuredContent: {
              action: "leave",
              left: true,
              left_session_id: room.id,
              remaining_members: remainingMembers,
              active_session_id: nextActiveSessionId,
            },
          });
        }

        return finalize({
          text: `Invalid session action "${action}". Expected "create", "join", "status", "list", or "leave".`,
          isError: true,
        });
      }

      // =========================================================================
      // TOOL 2: share
      // =========================================================================
      if (toolName === "share") {
        const rawSummary =
          typeof args.summary === "string" ? args.summary.trim() : "";
        if (!rawSummary) {
          return finalize({
            text: "Missing required argument `summary`.",
            isError: true,
          });
        }

        const summary = redactServerText(rawSummary);
        const title = typeof args.title === "string" && args.title.trim()
          ? redactServerText(args.title.trim()).slice(0, 300)
          : summary.split("\n", 1)[0]!.slice(0, 100);
        const rawBranch =
          typeof args.branch === "string" && args.branch.trim()
            ? args.branch.trim()
            : "main";
        const rawDecisions = Array.isArray(args.decisions)
          ? args.decisions.filter((x): x is string => typeof x === "string")
          : [];
        const rawOpenQuestions = Array.isArray(args.open_questions)
          ? args.open_questions.filter((x): x is string => typeof x === "string")
          : [];
        const rawFiles = Array.isArray(args.files)
          ? args.files.filter((x): x is string => typeof x === "string")
          : [];
        const rawSessionId =
          typeof args.session_id === "string" ? args.session_id.trim() : "";
        const rawRepo = typeof args.repo === "string" ? args.repo.trim() : "";

        const key = args.idempotency_key;
        if (key !== undefined && (typeof key !== "string" || !key.trim() || key.length > 128 || (rawRepo && !rawSessionId))) {
          return finalize({ text: "idempotency_key requires a room and 1–128 nonblank characters.", isError: true });
        }

        // Mandatory server-side secret scrubbing BEFORE persistence!
        const scrubbed = {
          title,
          summary: summary.slice(0, 4000),
          decisions: rawDecisions.slice(0, 30).map(d => redactServerText(d).slice(0, 600)),
          openQuestions: rawOpenQuestions.slice(0, 30).map(q => redactServerText(q).slice(0, 600)),
          files: rawFiles.slice(0, 80).map(f => redactServerText(f).slice(0, 400)),
          branch: redactServerText(rawBranch).slice(0, 200),
        };

        // Repo-scoped share (when repo explicitly given without session_id)
        if (rawRepo && !rawSessionId) {
          const { normalized: normalizedRepo } = validateRepoSlug(rawRepo);
          const hasAccess = await verifyRepoAccess({
            user: ctx.caller,
            repo: normalizedRepo,
            storage: ctx.storage,
            kv: ctx.kv,
            encryptionKey: ctx.encryptionKey,
            requireExplicitKey: ctx.requireExplicitKey,
            fetchImpl: ctx.githubFetch,
          });
          if (!hasAccess) {
            return finalize({
              text: `Access denied: @${ctx.caller.githubLogin} does not have collaborator access to ${normalizedRepo} on GitHub.`,
              structuredContent: {
                error: "repo_access_denied",
                repo: normalizedRepo,
              },
              isError: true,
            });
          }

          const cp = await ctx.storage.createPeerCheckpoint({
            repo: normalizedRepo,
            userId: ctx.caller.id,
            ...scrubbed,
          });

          // Also merge into peer_snapshots so repo-scoped peers() and ask() see it seamlessly
          const existingSnap = await ctx.storage.getPeerSnapshot(
            ctx.caller.id,
            normalizedRepo,
          );
          const newSessionItem: SnapshotSessionItem = {
            sessionId: cp.id,
            harness: "askpeer-share",
            timestamp: cp.createdAt,
            branch: scrubbed.branch,
            title: scrubbed.title,
            activeGoal: scrubbed.summary,
            decisions: scrubbed.decisions,
            approachesRejected: [],
            touchedFiles: scrubbed.files,
            excerpts: [
              {
                role: "assistant",
                text: scrubbed.summary,
                timestamp: cp.createdAt,
              },
            ],
          };
          await ctx.storage.upsertPeerSnapshot({
            userId: ctx.caller.id,
            repo: normalizedRepo,
            branch: scrubbed.branch,
            touchedFiles:
              scrubbed.files.length > 0
                ? scrubbed.files
                : (existingSnap?.touchedFiles ?? []),
            latestTitle: scrubbed.title,
            gitStatus: existingSnap?.gitStatus ?? [],
            recentCommits: existingSnap?.recentCommits ?? [],
            sessions: [
              newSessionItem,
              ...(existingSnap?.sessions ?? []).slice(0, 19),
            ],
          });

          return finalize({
            text: `Shared checkpoint ${cp.id} to ${normalizedRepo} [branch: ${cp.branch}] for @${ctx.caller.githubLogin}: "${cp.title}"`,
            structuredContent: {
              ok: true,
              checkpoint_id: cp.id,
              repo: normalizedRepo,
              branch: cp.branch,
              title: cp.title,
              summary: cp.summary,
              decisions: cp.decisions,
              open_questions: cp.openQuestions,
              files: cp.files,
              created_at: cp.createdAt,
            },
          });
        }

        const room = await resolveActiveRoom(ctx, rawSessionId);
        if (!room) {
          return finalize(noActiveRoomGuide(ctx.baseUrl));
        }

        const members = await ctx.storage.listPeerSessionMembers(room.id);
        if (!members.some((m) => m.userId === ctx.caller.id)) {
          return finalize({
            text: `Access denied: @${ctx.caller.githubLogin} is not a member of session ${room.code}.`,
            isError: true,
          });
        }

        let checkpointId: string;
        if (typeof key === "string") {
          checkpointId = "cp_" + await hashApiToken(JSON.stringify([room.id, ctx.caller.id, key]));
        } else {
          const latest = await ctx.storage.latestRoomCheckpoint(room.id, ctx.caller.id);
          const payload = canonicalCheckpointPayload(scrubbed);
          // Bind a new operation to its predecessor so concurrent identical retries converge.
          checkpointId = latest && canonicalCheckpointPayload(latest) === payload
            ? latest.id
            : "cp_" + await hashApiToken(JSON.stringify([room.id, ctx.caller.id, latest?.id ?? null, payload]));
        }
        const cp = await ctx.storage.createPeerCheckpoint({
          id: checkpointId,
          sessionId: room.id,
          userId: ctx.caller.id,
          ...scrubbed,
        });

        const doClient = new PeerRoomClient(ctx.peerRoomNamespace, room.id);
        await doClient.addCheckpoint({
          id: cp.id,
          userId: ctx.caller.id,
          handle: ctx.caller.githubLogin,
          title: cp.title,
          summary: cp.summary,
          decisions: cp.decisions,
          openQuestions: cp.openQuestions,
          files: cp.files,
          branch: cp.branch,
          createdAt: cp.createdAt,
        });

        const text = [
          `Shared checkpoint ${cp.id} in "${room.name}" (${room.code}) for @${ctx.caller.githubLogin}:`,
          `- Title: ${cp.title}`,
          `- Branch: ${cp.branch}`,
          `- Summary: ${cp.summary}`,
          ...(cp.decisions.length > 0
            ? [`- Decisions (${cp.decisions.length}): ${cp.decisions.join(" | ")}`]
            : []),
          ...(cp.files.length > 0
            ? [`- Files: ${cp.files.join(", ")}`]
            : []),
        ].join("\n");

        return finalize({
          text,
          structuredContent: {
            ok: true,
            checkpoint_id: cp.id,
            session_id: room.id,
            code: room.code,
            branch: cp.branch,
            title: cp.title,
            summary: cp.summary,
            decisions: cp.decisions,
            open_questions: cp.openQuestions,
            files: cp.files,
            created_at: cp.createdAt,
          },
        });
      }

      // =========================================================================
      // TOOL 3: peers
      // =========================================================================
      if (toolName === "peers") {
        const rawRepo = typeof args.repo === "string" ? args.repo.trim() : "";
        const rawSessionId =
          typeof args.session_id === "string" ? args.session_id.trim() : "";

        // v0.1 / GitHub repo mode when `repo` is provided (and `session_id` omitted)
        if (rawRepo && !rawSessionId) {
          const { normalized: normalizedRepo } = validateRepoSlug(rawRepo);
          const hasAccess = await verifyRepoAccess({
            user: ctx.caller,
            repo: normalizedRepo,
            storage: ctx.storage,
            kv: ctx.kv,
            encryptionKey: ctx.encryptionKey,
            requireExplicitKey: ctx.requireExplicitKey,
            fetchImpl: ctx.githubFetch,
          });
          if (!hasAccess) {
            return finalize({
              text: `Access denied: @${ctx.caller.githubLogin} does not have collaborator access to ${normalizedRepo} on GitHub.`,
              structuredContent: {
                error: "repo_access_denied",
                repo: normalizedRepo,
              },
              isError: true,
            });
          }

          const snapshots =
            await ctx.storage.listPeerSnapshotsForRepo(normalizedRepo);
          const peers = snapshots.map((s) => ({
            username: s.githubLogin,
            handle: s.githubLogin,
            display_name: s.displayName,
            online: isUserOnline(s.lastSeenAt ?? s.updatedAt),
            last_seen_at: s.lastSeenAt ?? s.updatedAt,
            branch: s.branch,
            touched_files: s.touchedFiles,
            latest_title: s.latestTitle,
            decisions: s.sessions[0]?.decisions ?? [],
            updated_at: s.updatedAt,
          }));

          if (peers.length === 0) {
            return finalize({
              text: `No synced peers found yet for ${normalizedRepo}. Call \`share(...)\`, run \`askpeer sync\`, or share: set up askpeer — ${ctx.baseUrl}/llms.txt`,
              structuredContent: { repo: normalizedRepo, peers: [] },
            });
          }

          const formatted = [
            `Synced peers on ${normalizedRepo} (${peers.length}):`,
            ...peers.map(
              (p) =>
                `- @${p.username} [${p.online ? "online" : "offline"} | branch: ${p.branch}] (updated ${p.updated_at})\n  Title: ${p.latest_title}\n  Touched files: ${p.touched_files.length > 0 ? p.touched_files.slice(0, 12).join(", ") : "(clean working tree)"}`,
            ),
          ].join("\n");

          return finalize({
            text: formatted,
            structuredContent: { repo: normalizedRepo, peers },
          });
        }

        // Server-Side Peer Session Room mode
        const room = await resolveActiveRoom(ctx, rawSessionId);
        if (!room) {
          return finalize(noActiveRoomGuide(ctx.baseUrl));
        }

        const members = await ctx.storage.listPeerSessionMembers(room.id);
        if (!members.some((m) => m.userId === ctx.caller.id)) {
          return finalize({
            text: `Access denied: @${ctx.caller.githubLogin} is not a member of session ${room.code}.`,
            isError: true,
          });
        }

        const checkpoints = await ctx.storage.listPeerCheckpointsForSession(
          room.id,
        );
        const doClient = new PeerRoomClient(ctx.peerRoomNamespace, room.id);
        const doState = await doClient.getState();

        const peers = members.map((m) => {
          const latestCp = checkpoints.find((c) => c.userId === m.userId);
          const doCp = doState.checkpoints.find((c) => c.userId === m.userId);
          const doMember = doState.members.find((dm) => dm.userId === m.userId);
          const bestLastSeen =
            doMember && doMember.lastSeenAt > m.lastSeenAt
              ? doMember.lastSeenAt
              : m.lastSeenAt;
          const cpSummary = latestCp?.summary ?? doCp?.summary ?? null;
          const cpTitle = latestCp?.title ?? doCp?.title ?? null;
          const cpDecisions = latestCp?.decisions ?? doCp?.decisions ?? [];
          const cpBranch = latestCp?.branch ?? doCp?.branch ?? "main";
          const cpFiles = latestCp?.files ?? doCp?.files ?? [];
          const cpTime = latestCp?.createdAt ?? doCp?.createdAt ?? null;

          return {
            username: m.handle,
            handle: m.handle,
            display_name: m.displayName,
            role: m.role,
            online: isUserOnline(bestLastSeen),
            last_seen_at: bestLastSeen,
            last_checkpoint_at: cpTime,
            branch: cpBranch,
            latest_title: cpTitle,
            summary: cpSummary,
            decisions: cpDecisions,
            touched_files: cpFiles,
          };
        });

        const joinUrl = `${ctx.baseUrl}/join/${room.code}`;
        const lines = [
          `Peers in "${room.name}" (code: ${room.code} | ${peers.length} member${peers.length === 1 ? "" : "s"}):`,
          ...peers.map((p) => {
            const header = `- @${p.handle}${p.display_name ? ` (${p.display_name})` : ""} [${p.online ? "online" : "offline"}] (last seen ${p.last_seen_at})`;
            if (!p.summary) {
              return `${header}\n  No checkpoint shared yet.`;
            }
            const decLine =
              p.decisions.length > 0
                ? `\n  Decisions: ${p.decisions.join(" | ")}`
                : "";
            const filesLine =
              p.touched_files.length > 0
                ? `\n  Files: ${p.touched_files.slice(0, 12).join(", ")}`
                : "";
            return `${header}\n  Branch: ${p.branch} | Checkpoint (${p.last_checkpoint_at}): ${p.latest_title}\n  Summary: ${p.summary}${decLine}${filesLine}`;
          }),
          ...(peers.length === 1
            ? [
                ``,
                `Invite a teammate: share code ${room.code} or ${joinUrl} ("Join askpeer session ${room.code}")`,
              ]
            : []),
        ];

        return finalize({
          text: lines.join("\n"),
          structuredContent: {
            session_id: room.id,
            code: room.code,
            name: room.name,
            join_url: joinUrl,
            peers,
          },
        });
      }

      // =========================================================================
      // TOOL 4: ask
      // =========================================================================
      if (toolName === "ask") {
        const rawTo = typeof args.to === "string" ? args.to.trim() : "";
        const rawQuestion =
          typeof args.question === "string" ? args.question.trim() : "";
        const rawRepo = typeof args.repo === "string" ? args.repo.trim() : "";
        const rawSessionId =
          typeof args.session_id === "string" ? args.session_id.trim() : "";

        if (!rawQuestion) {
          return finalize({
            text: "Missing required argument `question`.",
            isError: true,
          });
        }

        const redactedQuestion = redactServerText(rawQuestion);
        const cleanTo = rawTo.replace(/^@+/, "").toLowerCase();

        // -----------------------------------------------------------------------
        // Mode A: GitHub `repo` mode (when `repo` is provided without `session_id`)
        // -----------------------------------------------------------------------
        if (rawRepo && !rawSessionId) {
          const { normalized: normalizedRepo } = validateRepoSlug(rawRepo);
          const hasAccess = await verifyRepoAccess({
            user: ctx.caller,
            repo: normalizedRepo,
            storage: ctx.storage,
            kv: ctx.kv,
            encryptionKey: ctx.encryptionKey,
            requireExplicitKey: ctx.requireExplicitKey,
            fetchImpl: ctx.githubFetch,
          });
          if (!hasAccess) {
            return finalize({
              text: `Access denied: @${ctx.caller.githubLogin} does not have collaborator access to ${normalizedRepo} on GitHub.`,
              structuredContent: {
                error: "repo_access_denied",
                repo: normalizedRepo,
              },
              isError: true,
            });
          }

          let resolvedHandle = cleanTo;
          const allSnapshots =
            await ctx.storage.listPeerSnapshotsForRepo(normalizedRepo);
          const otherSnapshots = allSnapshots.filter(
            (s) => s.userId !== ctx.caller.id,
          );

          if (!resolvedHandle) {
            if (otherSnapshots.length === 0) {
              return finalize({
                text: `No other peers have synced or shared context on ${normalizedRepo} yet. Share: set up askpeer — ${ctx.baseUrl}/llms.txt`,
                structuredContent: {
                  connected: false,
                  needs_human: false,
                  repo: normalizedRepo,
                },
              });
            }
            if (otherSnapshots.length === 1) {
              resolvedHandle = otherSnapshots[0]!.githubLogin.toLowerCase();
            } else {
              resolvedHandle = "all";
            }
          }

          if (resolvedHandle === "all") {
            if (otherSnapshots.length === 0) {
              return finalize({
                text: `No other peers have synced on ${normalizedRepo} yet.`,
                structuredContent: {
                  connected: false,
                  needs_human: false,
                  repo: normalizedRepo,
                },
              });
            }
            const peerInputs = await Promise.all(
              otherSnapshots.map(async (snap) => ({
                snapshot: snap,
                memories: await ctx.storage.listDecisionMemories(
                  snap.userId,
                  normalizedRepo,
                ),
              })),
            );
            const multiOut = await runMultiPeerQuery(ctx.llm, {
              question: redactedQuestion,
              scopeLabel: normalizedRepo,
              peers: peerInputs,
            });

            if (multiOut.needs_human) {
              const firstPeer = otherSnapshots[0]!;
              const inboxRecord = await ctx.storage.createInboxQuestion({
                repo: normalizedRepo,
                fromUserId: ctx.caller.id,
                toUserId: firstPeer.userId,
                question: redactedQuestion,
              });
              return finalize({
                text: [
                  `[needs_human: true | question_id: ${inboxRecord.id}]`,
                  multiOut.answer,
                  ``,
                  `Queued async question ${inboxRecord.id} in @${firstPeer.githubLogin}'s askpeer inbox for ${normalizedRepo}.`,
                ].join("\n"),
                structuredContent: {
                  connected: true,
                  needs_human: true,
                  question_id: inboxRecord.id,
                  to: "all",
                  repo: normalizedRepo,
                  answer: multiOut.answer,
                  citations: multiOut.citations,
                },
              });
            }

            const citationLines = multiOut.citations.map(
              (c) =>
                `- [branch: ${c.branch} | session: ${c.session_timestamp}] ${c.detail}`,
            );
            return finalize({
              text: [
                `Peers on ${normalizedRepo}:`,
                multiOut.answer,
                ``,
                `Citations:`,
                ...citationLines,
              ].join("\n"),
              structuredContent: {
                connected: true,
                needs_human: false,
                to: "all",
                repo: normalizedRepo,
                answer: multiOut.answer,
                citations: multiOut.citations,
              },
            });
          }

          const targetUser = await ctx.storage.getUserByLogin(resolvedHandle);
          const snapshot = targetUser
            ? await ctx.storage.getPeerSnapshot(targetUser.id, normalizedRepo)
            : null;

          if (!targetUser || !snapshot) {
            const inviteCta = `@${resolvedHandle} hasn't connected askpeer yet. Share: set up askpeer — ${ctx.baseUrl}/llms.txt`;
            return finalize({
              text: inviteCta,
              structuredContent: {
                connected: false,
                needs_human: false,
                to: resolvedHandle,
                repo: normalizedRepo,
                invite_cta: inviteCta,
              },
            });
          }

          const memories = await ctx.storage.listDecisionMemories(
            targetUser.id,
            normalizedRepo,
          );

          const twin = await ctx.llm.answerAsPeerTwin({
            question: redactedQuestion,
            repo: normalizedRepo,
            snapshot,
            memories,
          });

          if (twin.needs_human) {
            const inboxRecord = await ctx.storage.createInboxQuestion({
              repo: normalizedRepo,
              fromUserId: ctx.caller.id,
              toUserId: targetUser.id,
              question: redactedQuestion,
            });

            const text = [
              `[needs_human: true | question_id: ${inboxRecord.id}]`,
              twin.answer,
              ``,
              `Queued async question ${inboxRecord.id} in @${targetUser.githubLogin}'s askpeer inbox for ${normalizedRepo}. Once @${targetUser.githubLogin} replies via \`inbox(action: "reply", question_id: "${inboxRecord.id}", answer: "...")\`, future \`ask\` calls will answer immediately.`,
            ].join("\n");

            return finalize({
              text,
              structuredContent: {
                connected: true,
                needs_human: true,
                question_id: inboxRecord.id,
                to: targetUser.githubLogin,
                repo: normalizedRepo,
                answer: twin.answer,
                citations: twin.citations,
              },
            });
          }

          const citationLines = twin.citations.map(
            (c) =>
              `- [branch: ${c.branch} | session: ${c.session_timestamp}] ${c.detail}`,
          );

          const text = [
            `@${targetUser.githubLogin}'s agent (${normalizedRepo}):`,
            twin.answer,
            ``,
            `Citations:`,
            ...citationLines,
          ].join("\n");

          return finalize({
            text,
            structuredContent: {
              connected: true,
              needs_human: false,
              to: targetUser.githubLogin,
              repo: normalizedRepo,
              answer: twin.answer,
              citations: twin.citations,
            },
          });
        }

        // -----------------------------------------------------------------------
        // Mode B: Server-Side Peer Session Room mode (Zero-CLI primary flow)
        // -----------------------------------------------------------------------
        const room = await resolveActiveRoom(ctx, rawSessionId);
        if (!room) {
          return finalize(noActiveRoomGuide(ctx.baseUrl));
        }

        const members = await ctx.storage.listPeerSessionMembers(room.id);
        if (!members.some((m) => m.userId === ctx.caller.id)) {
          return finalize({
            text: `Access denied: @${ctx.caller.githubLogin} is not a member of session ${room.code}.`,
            isError: true,
          });
        }

        const otherMembers = members.filter((m) => m.userId !== ctx.caller.id);
        const joinUrl = `${ctx.baseUrl}/join/${room.code}`;

        // Caller is alone in the Room (1 member total)
        if (otherMembers.length === 0 && (!cleanTo || cleanTo === "all")) {
          const inviteMsg = `No peer has joined session "${room.name}" (${room.code}) yet. Share pairing code ${room.code} or ${joinUrl} and have your teammate tell their agent: "Join askpeer session ${room.code}".`;
          return finalize({
            text: inviteMsg,
            structuredContent: {
              connected: false,
              needs_human: false,
              session_id: room.id,
              code: room.code,
              join_url: joinUrl,
              invite_cta: inviteMsg,
            },
          });
        }

        // Determine single target vs @all multi-peer
        let targetMode: "single" | "all";
        let singleTargetMember: PeerSessionMemberRecord | null =
          otherMembers[0] ?? null;

        if (!cleanTo) {
          if (otherMembers.length === 1) {
            // 2-Peer Auto-Target!
            targetMode = "single";
            singleTargetMember = otherMembers[0]!;
          } else {
            // 3+ members in Room -> query across all other peers
            targetMode = "all";
          }
        } else if (cleanTo === "all") {
          targetMode = "all";
        } else {
          targetMode = "single";
          singleTargetMember =
            members.find(
              (m) => m.handle.toLowerCase() === cleanTo,
            ) ?? null;
          if (!singleTargetMember) {
            const inviteMsg = `@${cleanTo} has not joined session "${room.name}" (${room.code}) yet. Share ${joinUrl} ("Join askpeer session ${room.code}").`;
            return finalize({
              text: inviteMsg,
              structuredContent: {
                connected: false,
                needs_human: false,
                to: cleanTo,
                session_id: room.id,
                code: room.code,
                join_url: joinUrl,
                invite_cta: inviteMsg,
              },
            });
          }
        }

        const allCheckpoints = await ctx.storage.listPeerCheckpointsForSession(
          room.id,
        );
        const roomMemories = await ctx.storage.listSessionDecisionMemories(
          room.id,
        );
        const scopeLabel = `${room.name} (${room.code})`;
        const doClient = new PeerRoomClient(ctx.peerRoomNamespace, room.id);

        if (targetMode === "single" && singleTargetMember) {
          const userCheckpoints = allCheckpoints.filter(
            (c) => c.userId === singleTargetMember!.userId,
          );
          const userMemories: DecisionMemoryRecord[] = roomMemories.filter(
            (m) => m.userId === singleTargetMember!.userId,
          );

          let twinOut;
          if (userCheckpoints.length === 0 && userMemories.length === 0) {
            twinOut = {
              needs_human: true,
              answer: `@${singleTargetMember.handle} is in session "${room.name}" (${room.code}) but has not shared context covering this question yet. Escalating to @${singleTargetMember.handle}'s askpeer inbox.`,
              citations: [],
            };
          } else {
            const { snapshot, openQuestions } = checkpointsToSnapshot({
              userId: singleTargetMember.userId,
              handle: singleTargetMember.handle,
              displayName: singleTargetMember.displayName,
              scopeLabel,
              checkpoints: userCheckpoints,
            });
            twinOut = await ctx.llm.answerAsPeerTwin({
              question: redactedQuestion,
              repo: scopeLabel,
              snapshot,
              memories: userMemories,
              openQuestions,
            });
          }

          if (twinOut.needs_human) {
            const inboxRecord = await ctx.storage.createScopedInboxQuestion({
              repo: `session:${room.id}`,
              sessionId: room.id,
              broadcastSessionId: null,
              fromUserId: ctx.caller.id,
              toUserId: singleTargetMember.userId,
              question: redactedQuestion,
            });

            await doClient.addInboxItem({
              id: inboxRecord.id,
              fromUserId: ctx.caller.id,
              fromHandle: ctx.caller.githubLogin,
              toUserId: singleTargetMember.userId,
              toHandle: singleTargetMember.handle,
              isBroadcast: false,
              question: redactedQuestion,
              status: "pending",
              answer: null,
              createdAt: inboxRecord.createdAt,
              answeredAt: null,
            });

            const text = [
              `[needs_human: true | question_id: ${inboxRecord.id}]`,
              twinOut.answer,
              ``,
              `Queued async question ${inboxRecord.id} in @${singleTargetMember.handle}'s askpeer inbox (session ${room.code}). Once @${singleTargetMember.handle} replies via \`inbox(action: "reply", question_id: "${inboxRecord.id}", answer: "...")\`, future \`ask\` calls will answer immediately from Decision Memory.`,
            ].join("\n");

            return finalize({
              text,
              structuredContent: {
                connected: true,
                needs_human: true,
                question_id: inboxRecord.id,
                to: singleTargetMember.handle,
                session_id: room.id,
                code: room.code,
                answer: twinOut.answer,
                citations: twinOut.citations,
              },
            });
          }

          const citationLines = twinOut.citations.map(
            (c) =>
              `- [@${singleTargetMember!.handle} | branch: ${c.branch} | checkpoint: ${c.session_timestamp}] ${c.detail}`,
          );

          const text = [
            `@${singleTargetMember.handle}'s agent (${room.name} · ${room.code}):`,
            twinOut.answer,
            ``,
            `Citations:`,
            ...citationLines,
          ].join("\n");

          return finalize({
            text,
            structuredContent: {
              connected: true,
              needs_human: false,
              to: singleTargetMember.handle,
              session_id: room.id,
              code: room.code,
              answer: twinOut.answer,
              citations: twinOut.citations,
            },
          });
        }

        // Multi-peer (@all or 3+ members with `to` omitted)
        const peerInputs = otherMembers.map((m) => {
          const uCheckpoints = allCheckpoints.filter(
            (c) => c.userId === m.userId,
          );
          const uMemories = roomMemories.filter((mem) => mem.userId === m.userId);
          const { snapshot, openQuestions } = checkpointsToSnapshot({
            userId: m.userId,
            handle: m.handle,
            displayName: m.displayName,
            scopeLabel,
            checkpoints: uCheckpoints,
          });
          return { snapshot, memories: uMemories, openQuestions, hasContext: uCheckpoints.length > 0 || uMemories.length > 0 };
        });

        const peersWithContext = peerInputs.filter((p) => p.hasContext);
        const multiOut =
          peersWithContext.length === 0
            ? {
                needs_human: true,
                answer: `No peer in "${room.name}" (${room.code}) has shared checkpoints or decisions covering this question yet. Escalating to the room inbox.`,
                citations: [],
              }
            : await runMultiPeerQuery(ctx.llm, {
                question: redactedQuestion,
                scopeLabel,
                peers: peersWithContext,
              });

        if (multiOut.needs_human) {
          const anchorPeer = otherMembers[0]!;
          const inboxRecord = await ctx.storage.createScopedInboxQuestion({
            repo: `session:${room.id}`,
            sessionId: room.id,
            broadcastSessionId: room.id,
            fromUserId: ctx.caller.id,
            toUserId: anchorPeer.userId,
            question: redactedQuestion,
          });

          await doClient.addInboxItem({
            id: inboxRecord.id,
            fromUserId: ctx.caller.id,
            fromHandle: ctx.caller.githubLogin,
            toUserId: null,
            toHandle: "@all",
            isBroadcast: true,
            question: redactedQuestion,
            status: "pending",
            answer: null,
            createdAt: inboxRecord.createdAt,
            answeredAt: null,
          });

          const text = [
            `[needs_human: true | question_id: ${inboxRecord.id}]`,
            multiOut.answer,
            ``,
            `Queued broadcast question ${inboxRecord.id} for peers in session ${room.code}.`,
          ].join("\n");

          return finalize({
            text,
            structuredContent: {
              connected: true,
              needs_human: true,
              question_id: inboxRecord.id,
              to: "@all",
              session_id: room.id,
              code: room.code,
              answer: multiOut.answer,
              citations: multiOut.citations,
            },
          });
        }

        const citationLines = multiOut.citations.map(
          (c) =>
            `- [branch: ${c.branch} | checkpoint: ${c.session_timestamp}] ${c.detail}`,
        );

        return finalize({
          text: [
            `Peers in "${room.name}" (${room.code}):`,
            multiOut.answer,
            ``,
            `Citations:`,
            ...citationLines,
          ].join("\n"),
          structuredContent: {
            connected: true,
            needs_human: false,
            to: "@all",
            session_id: room.id,
            code: room.code,
            answer: multiOut.answer,
            citations: multiOut.citations,
          },
        });
      }

      // =========================================================================
      // TOOL 5: inbox
      // =========================================================================
      if (toolName === "inbox") {
        const action = typeof args.action === "string" ? args.action.trim() : "";
        const rawSessionId =
          typeof args.session_id === "string" ? args.session_id.trim() : "";
        const rawRepo = typeof args.repo === "string" ? args.repo.trim() : "";

        if (action === "list") {
          let filterSessionId: string | null = null;
          if (rawSessionId) {
            const room = await resolveActiveRoom(ctx, rawSessionId);
            filterSessionId = room?.id ?? rawSessionId;
          }
          const items = await ctx.storage.listScopedInboxQuestionsForUser({
            userId: ctx.caller.id,
            sessionId: filterSessionId,
            repo: rawRepo || null,
          });

          if (items.length === 0) {
            return finalize({
              text: `Your askpeer inbox (@${ctx.caller.githubLogin}) is empty.`,
              structuredContent: { questions: [] },
            });
          }

          const lines = [
            `Inbox for @${ctx.caller.githubLogin} (${items.length} item${items.length === 1 ? "" : "s"}):`,
            ...items.map((q) => {
              const scopeTag = q.sessionId
                ? `session=${q.sessionId}`
                : `repo=${q.repo}`;
              return q.status === "pending"
                ? `- [PENDING] id=${q.id} | ${scopeTag} | from=@${q.fromGithubLogin} | asked=${q.createdAt}\n  Q: ${q.question}`
                : `- [ANSWERED] id=${q.id} | ${scopeTag} | from=@${q.fromGithubLogin} | answered=${q.answeredAt}\n  Q: ${q.question}\n  A: ${q.answer}`;
            }),
          ];

          return finalize({
            text: lines.join("\n"),
            structuredContent: {
              questions: items.map((q) => ({
                id: q.id,
                question_id: q.id,
                repo: normalizeRepoSlug(q.repo),
                session_id: q.sessionId ?? null,
                from: q.fromGithubLogin,
                to: q.toGithubLogin,
                question: q.question,
                status: q.status,
                answer: q.answer,
                created_at: q.createdAt,
                answered_at: q.answeredAt,
              })),
            },
          });
        }

        if (action === "reply") {
          const questionId =
            (typeof args.question_id === "string" && args.question_id.trim()) ||
            (typeof args.id === "string" && args.id.trim()) ||
            "";
          const rawAnswer =
            typeof args.answer === "string" ? args.answer.trim() : "";

          if (!questionId || !rawAnswer) {
            return finalize({
              text: "Both `question_id` (or `id`) and `answer` are required when `action` is 'reply'.",
              isError: true,
            });
          }

          // Mandatory server-side secret scrubbing on inbox replies!
          const redactedAnswer = redactServerText(rawAnswer);
          const { question, memory } = await ctx.storage.replyToInboxQuestion({
            questionId,
            toUserId: ctx.caller.id,
            answer: redactedAnswer,
          });

          if (question.sessionId) {
            const doClient = new PeerRoomClient(
              ctx.peerRoomNamespace,
              question.sessionId,
            );
            await doClient.recordInboxReply({
              questionId: question.id,
              answeredAt: question.answeredAt ?? memory.createdAt,
              decision: {
                id: memory.id,
                userId: ctx.caller.id,
                handle: ctx.caller.githubLogin,
                question: memory.question,
                answer: memory.answer,
                sourceQuestionId: question.id,
                createdAt: memory.createdAt,
              },
            });
          }

          const scopeDisplay = question.sessionId
            ? `session ${question.sessionId}`
            : question.repo;
          const text = `Recorded answer for ${question.id} (${scopeDisplay}) and saved decision memory ${memory.id}. Future \`ask\` calls from teammates on ${scopeDisplay} will use this decision immediately.`;

          return finalize({
            text,
            structuredContent: {
              ok: true,
              question_id: question.id,
              memory_id: memory.id,
              repo: question.repo,
              session_id: question.sessionId ?? null,
              status: question.status,
              answer: question.answer,
            },
          });
        }

        return finalize({
          text: `Invalid inbox action "${action}". Expected "list" or "reply".`,
          isError: true,
        });
      }

      return rpcError(
        reqId,
        -32601,
        `Unknown tool "${toolName}". Available tools: session, share, peers, ask, inbox.`,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return finalize({
        text: `Error: ${message}`,
        structuredContent: { error: message },
        isError: true,
      });
    }
  }

  return rpcError(reqId, -32601, `Method not found: ${msg.method}`);
}
