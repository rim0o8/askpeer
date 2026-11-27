import {
  validateRepoSlug,
  verifyRepoAccess,
  type KvNamespaceLike,
} from "./github.js";
import type { LlmProvider } from "./llm.js";
import { redactServerText } from "./redact.js";
import {
  normalizeRepoSlug,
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

export const MCP_TOOLS_DEFINITION = [
  {
    name: "peers",
    description:
      "List teammates who have synced coding agent sessions on a shared GitHub repository (owner/repo), including their active branch, touched files, latest session summary title, and last updated timestamp.",
    inputSchema: {
      type: "object",
      properties: {
        repo: {
          type: "string",
          description: "GitHub repository slug in owner/repo format (e.g. 'acme/backend').",
        },
      },
      required: ["repo"],
      additionalProperties: false,
    },
  },
  {
    name: "ask",
    description:
      "Ask a teammate's coding agent twin (@username) a question grounded strictly in their synced coding sessions, git branch/status, and recorded decision memories for owner/repo. Returns cited answers in seconds or queues an async inbox question (needs_human: true) when genuinely undecided.",
    inputSchema: {
      type: "object",
      properties: {
        to: {
          type: "string",
          description: "GitHub username of the teammate to ask (with or without leading @).",
        },
        question: {
          type: "string",
          description: "Specific technical or coordination question for the teammate's agent.",
        },
        repo: {
          type: "string",
          description: "GitHub repository slug in owner/repo format.",
        },
      },
      required: ["to", "question", "repo"],
      additionalProperties: false,
    },
  },
  {
    name: "inbox",
    description:
      "List async questions escalated to you by teammates' agents, or reply to a question_id (which also saves your answer into decision_memories so future ask calls resolve automatically).",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["list", "reply"],
          description: "'list' to view pending/recent inbox questions; 'reply' to answer one.",
        },
        question_id: {
          type: "string",
          description: "ID of the inbox question to answer (required when action is 'reply').",
        },
        answer: {
          type: "string",
          description: "Your answer to record and share (required when action is 'reply').",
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

function toolResult(
  text: string,
  structuredContent?: Record<string, unknown>,
  isError = false,
): Record<string, unknown> {
  return {
    content: [{ type: "text", text }],
    ...(structuredContent ? { structuredContent } : {}),
    ...(isError ? { isError: true } : {}),
  };
}

export interface McpRuntimeContext {
  caller: UserRecord;
  baseUrl: string;
  storage: StorageAdapter;
  kv?: KvNamespaceLike;
  llm: LlmProvider;
  encryptionKey?: string;
  requireExplicitKey?: boolean;
  githubFetch?: typeof fetch;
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

    return rpcResult(reqId, {
      protocolVersion: negotiatedVersion,
      capabilities: {
        tools: {
          listChanged: false,
        },
      },
      serverInfo: {
        name: "askpeer",
        version: "0.1.0",
      },
      instructions:
        "Ask your teammate's coding agent on shared GitHub repositories without interrupting them. Available tools: peers, ask, inbox.",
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

    try {
      if (toolName === "peers") {
        const rawRepo = typeof args.repo === "string" ? args.repo : "";
        if (!rawRepo.trim()) {
          return rpcResult(
            reqId,
            toolResult("Missing required argument `repo` (expected 'owner/repo').", undefined, true),
          );
        }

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
          return rpcResult(
            reqId,
            toolResult(
              `Access denied: @${ctx.caller.githubLogin} does not have collaborator access to ${normalizedRepo} on GitHub.`,
              { error: "repo_access_denied", repo: normalizedRepo },
              true,
            ),
          );
        }

        const snapshots = await ctx.storage.listPeerSnapshotsForRepo(normalizedRepo);
        const peers = snapshots.map((s) => ({
          username: s.githubLogin,
          branch: s.branch,
          touched_files: s.touchedFiles,
          latest_title: s.latestTitle,
          updated_at: s.updatedAt,
        }));

        if (peers.length === 0) {
          return rpcResult(
            reqId,
            toolResult(
              `No synced peers found yet for ${normalizedRepo}. Run \`askpeer sync\` or share: set up askpeer — ${ctx.baseUrl}/llms.txt`,
              { repo: normalizedRepo, peers: [] },
            ),
          );
        }

        const formatted = [
          `Synced peers on ${normalizedRepo} (${peers.length}):`,
          ...peers.map(
            (p) =>
              `- @${p.username} [branch: ${p.branch}] (updated ${p.updated_at})\n  Title: ${p.latest_title}\n  Touched files: ${p.touched_files.length > 0 ? p.touched_files.slice(0, 12).join(", ") : "(clean working tree)"}`,
          ),
        ].join("\n");

        return rpcResult(
          reqId,
          toolResult(formatted, { repo: normalizedRepo, peers }),
        );
      }

      if (toolName === "ask") {
        const rawTo = typeof args.to === "string" ? args.to : "";
        const rawQuestion = typeof args.question === "string" ? args.question : "";
        const rawRepo = typeof args.repo === "string" ? args.repo : "";

        const cleanTo = rawTo.trim().replace(/^@+/, "");
        if (!cleanTo || !rawQuestion.trim() || !rawRepo.trim()) {
          return rpcResult(
            reqId,
            toolResult(
              "Missing required arguments: `to`, `question`, and `repo` are all required.",
              undefined,
              true,
            ),
          );
        }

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
          return rpcResult(
            reqId,
            toolResult(
              `Access denied: @${ctx.caller.githubLogin} does not have collaborator access to ${normalizedRepo} on GitHub.`,
              { error: "repo_access_denied", repo: normalizedRepo },
              true,
            ),
          );
        }

        const targetUser = await ctx.storage.getUserByLogin(cleanTo);
        const snapshot = targetUser
          ? await ctx.storage.getPeerSnapshot(targetUser.id, normalizedRepo)
          : null;

        if (!targetUser || !snapshot) {
          const inviteCta = `@${cleanTo} hasn't connected askpeer yet. Share: set up askpeer — ${ctx.baseUrl}/llms.txt`;
          return rpcResult(
            reqId,
            toolResult(inviteCta, {
              connected: false,
              needs_human: false,
              to: cleanTo,
              repo: normalizedRepo,
              invite_cta: inviteCta,
            }),
          );
        }

        const redactedQuestion = redactServerText(rawQuestion.trim());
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

          return rpcResult(
            reqId,
            toolResult(text, {
              connected: true,
              needs_human: true,
              question_id: inboxRecord.id,
              to: targetUser.githubLogin,
              repo: normalizedRepo,
              answer: twin.answer,
              citations: twin.citations,
            }),
          );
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

        return rpcResult(
          reqId,
          toolResult(text, {
            connected: true,
            needs_human: false,
            to: targetUser.githubLogin,
            repo: normalizedRepo,
            answer: twin.answer,
            citations: twin.citations,
          }),
        );
      }

      if (toolName === "inbox") {
        const action = typeof args.action === "string" ? args.action : "";
        if (action === "list") {
          const items = await ctx.storage.listInboxQuestionsForUser(ctx.caller.id);

          if (items.length === 0) {
            return rpcResult(
              reqId,
              toolResult(`Your askpeer inbox (@${ctx.caller.githubLogin}) is empty.`, {
                questions: [],
              }),
            );
          }

          const lines = [
            `Inbox for @${ctx.caller.githubLogin} (${items.length} item${items.length === 1 ? "" : "s"}):`,
            ...items.map((q) =>
              q.status === "pending"
                ? `- [PENDING] id=${q.id} | repo=${q.repo} | from=@${q.fromGithubLogin} | asked=${q.createdAt}\n  Q: ${q.question}`
                : `- [ANSWERED] id=${q.id} | repo=${q.repo} | from=@${q.fromGithubLogin} | answered=${q.answeredAt}\n  Q: ${q.question}\n  A: ${q.answer}`,
            ),
          ];

          return rpcResult(
            reqId,
            toolResult(lines.join("\n"), {
              questions: items.map((q) => ({
                id: q.id,
                repo: normalizeRepoSlug(q.repo),
                from: q.fromGithubLogin,
                to: q.toGithubLogin,
                question: q.question,
                status: q.status,
                answer: q.answer,
                created_at: q.createdAt,
                answered_at: q.answeredAt,
              })),
            }),
          );
        }

        if (action === "reply") {
          const questionId =
            typeof args.question_id === "string" ? args.question_id.trim() : "";
          const rawAnswer =
            typeof args.answer === "string" ? args.answer.trim() : "";

          if (!questionId || !rawAnswer) {
            return rpcResult(
              reqId,
              toolResult(
                "Both `question_id` and `answer` are required when `action` is 'reply'.",
                undefined,
                true,
              ),
            );
          }

          const redactedAnswer = redactServerText(rawAnswer);
          const { question, memory } = await ctx.storage.replyToInboxQuestion({
            questionId,
            toUserId: ctx.caller.id,
            answer: redactedAnswer,
          });

          const text = `Recorded answer for ${question.id} (${question.repo}) and saved decision memory ${memory.id}. Future \`ask\` calls from teammates on ${question.repo} will use this decision immediately.`;

          return rpcResult(
            reqId,
            toolResult(text, {
              ok: true,
              question_id: question.id,
              memory_id: memory.id,
              repo: question.repo,
              status: question.status,
              answer: question.answer,
            }),
          );
        }

        return rpcResult(
          reqId,
          toolResult(
            `Invalid inbox action "${action}". Expected "list" or "reply".`,
            undefined,
            true,
          ),
        );
      }

      return rpcError(
        reqId,
        -32601,
        `Unknown tool "${toolName}". Available tools: peers, ask, inbox.`,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return rpcResult(reqId, toolResult(`Error: ${message}`, { error: message }, true));
    }
  }

  return rpcError(reqId, -32601, `Method not found: ${msg.method}`);
}
