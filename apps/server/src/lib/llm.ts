import { z } from "zod";
import type { DecisionMemoryRecord, PeerSnapshotRecord } from "./storage.js";

export const TwinResponseSchema = z.object({
  needs_human: z.boolean(),
  answer: z.string(),
  citations: z.array(
    z.object({
      branch: z.string(),
      session_timestamp: z.string(),
      detail: z.string(),
    }),
  ),
});

export type TwinModelOutput = z.infer<typeof TwinResponseSchema>;

export interface AskTwinInput {
  question: string;
  repo: string;
  snapshot: PeerSnapshotRecord;
  memories: DecisionMemoryRecord[];
  openQuestions?: string[];
}

export interface AskMultiTwinInput {
  question: string;
  scopeLabel: string;
  peers: Array<{
    snapshot: PeerSnapshotRecord;
    memories: DecisionMemoryRecord[];
    openQuestions?: string[];
  }>;
}

export interface LlmProvider {
  answerAsPeerTwin(input: AskTwinInput): Promise<TwinModelOutput>;
  answerAcrossPeerTwins?(input: AskMultiTwinInput): Promise<TwinModelOutput>;
}

export function buildGroundingContext(
  snapshot: PeerSnapshotRecord,
  memories: DecisionMemoryRecord[],
  openQuestions?: string[],
): string {
  const sections: string[] = [];

  sections.push(
    `Scope: ${snapshot.repo}\nTeammate: @${snapshot.githubLogin}\nCurrent Branch: ${snapshot.branch}\nSnapshot Updated At: ${snapshot.updatedAt}\nLatest Session Title: ${snapshot.latestTitle}`,
  );

  if (snapshot.touchedFiles.length > 0) {
    sections.push(`Touched Files:\n- ${snapshot.touchedFiles.join("\n- ")}`);
  }

  if (snapshot.gitStatus.length > 0) {
    sections.push(
      `Git Working Tree Status:\n${snapshot.gitStatus.map((s) => `  ${s.status} ${s.path}`).join("\n")}`,
    );
  }

  if (snapshot.recentCommits.length > 0) {
    sections.push(
      `Recent Commits:\n${snapshot.recentCommits.map((c) => `  ${c.sha} ${c.subject}`).join("\n")}`,
    );
  }

  if (memories.length > 0) {
    sections.push(
      `Recorded Human Decision Memories (authoritative answers previously given by @${snapshot.githubLogin}):\n` +
        memories
          .map(
            (m, idx) =>
              `  [Decision Memory #${idx + 1} | author=@${m.handle || snapshot.githubLogin} | timestamp=${m.createdAt} | branch=${snapshot.branch}]\n  Q: ${m.question}\n  A: ${m.answer}`,
          )
          .join("\n\n"),
    );
  }

  if (openQuestions && openQuestions.length > 0) {
    sections.push(
      `Explicitly Open / Undecided Questions (NOT yet decided unless answered in Decision Memories above):\n- ${openQuestions.join("\n- ")}`,
    );
  }

  if (snapshot.sessions.length > 0) {
    sections.push(
      `Shared Checkpoints & Synced Coding Agent Sessions:\n` +
        snapshot.sessions
          .map((s, idx) => {
            const parts = [
              `  [Session #${idx + 1} | harness=${s.harness} | timestamp=${s.timestamp} | branch=${s.branch || snapshot.branch}]`,
              `  Title: ${s.title}`,
              `  Active Goal / Summary: ${s.activeGoal}`,
            ];
            if (s.touchedFiles.length > 0) {
              parts.push(`  Touched Files: ${s.touchedFiles.join(", ")}`);
            }
            if (s.decisions.length > 0) {
              parts.push(`  Decisions: ${s.decisions.join(" | ")}`);
            }
            if (s.approachesRejected.length > 0) {
              parts.push(`  Rejected Approaches: ${s.approachesRejected.join(" | ")}`);
            }
            if (s.excerpts.length > 0) {
              parts.push(
                `  Key Excerpts:\n` +
                  s.excerpts
                    .map(
                      (e) =>
                        `    (${e.role}${e.timestamp ? ` @ ${e.timestamp}` : ""}): ${e.text}`,
                    )
                    .join("\n"),
              );
            }
            return parts.join("\n");
          })
          .join("\n\n"),
    );
  }

  return sections.join("\n\n---\n\n");
}

/**
 * Pure Web Standard `fetch` Gemini Flash provider.
 * Works identically on Cloudflare Workers and Node.js / Google Cloud Run without Node-only SDKs.
 */
const defaultSafeFetch: typeof fetch = (...args) => globalThis.fetch(...args);

export class GeminiFlashFetchProvider implements LlmProvider {
  private readonly model: string;
  private readonly fetchFn: typeof fetch;

  constructor(
    private readonly opts: {
      apiKey: string;
      model?: string;
      fetchImpl?: typeof fetch;
    },
  ) {
    this.model = (opts.model || "gemini-3.8-flash").replace(/^google\//, "");
    const custom = opts.fetchImpl;
    this.fetchFn = custom
      ? (...args: Parameters<typeof fetch>) => custom(...args)
      : defaultSafeFetch;
  }

  private async invokeGemini(
    systemText: string,
    userText: string,
  ): Promise<TwinModelOutput> {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent`;
    const doFetch = this.fetchFn;

    const res = await doFetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": this.opts.apiKey,
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: systemText }],
        },
        contents: [
          {
            role: "user",
            parts: [{ text: userText }],
          },
        ],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: "application/json",
          responseSchema: {
            type: "OBJECT",
            required: ["needs_human", "answer", "citations"],
            properties: {
              needs_human: { type: "BOOLEAN" },
              answer: { type: "STRING" },
              citations: {
                type: "ARRAY",
                items: {
                  type: "OBJECT",
                  required: ["branch", "session_timestamp", "detail"],
                  properties: {
                    branch: { type: "STRING" },
                    session_timestamp: { type: "STRING" },
                    detail: { type: "STRING" },
                  },
                },
              },
            },
          },
        },
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(
        `Gemini API HTTP ${res.status}: ${errText.slice(0, 240)}`,
      );
    }

    const payload = (await res.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
    };
    const rawJson = payload.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
    return TwinResponseSchema.parse(JSON.parse(rawJson));
  }

  async answerAsPeerTwin(input: AskTwinInput): Promise<TwinModelOutput> {
    const context = buildGroundingContext(
      input.snapshot,
      input.memories,
      input.openQuestions,
    );
    const systemText = `You are @${input.snapshot.githubLogin}'s coding agent twin for "${input.repo}".
Answer a teammate's question in 1-3 concise paragraphs based STRICTLY AND ONLY on @${input.snapshot.githubLogin}'s shared checkpoints, synced coding sessions, git state (branch, touched files, commits), and recorded human decision memories provided below.

STRICT GROUNDING RULES:
1. NEVER invent, guess, or extrapolate plans, timelines, pricing, or architectural choices not explicitly supported by the provided context.
2. Check "Recorded Human Decision Memories" first — if @${input.snapshot.githubLogin} already answered a matching or related question there, set needs_human=false and answer directly citing that decision memory's timestamp and branch.
3. Whenever shared checkpoints, synced sessions, touched files, commits, or decision memories answer the question, set needs_human=false and include at least one citation with branch, session_timestamp, and detail mentioning @${input.snapshot.githubLogin}.
4. If the question asks about something genuinely NOT present in shared checkpoints, synced sessions, git state, or decision memories (or listed as an unresolved open question without a Decision Memory answer), set needs_human=true.`;

    const userText = `GROUNDING CONTEXT FOR @${input.snapshot.githubLogin} ON ${input.repo}:\n\n${context}\n\n===\nTEAMMATE QUESTION:\n${input.question}`;
    const parsed = await this.invokeGemini(systemText, userText);
    return ensureCitationsWhenGrounded(parsed, input);
  }

  async answerAcrossPeerTwins(
    input: AskMultiTwinInput,
  ): Promise<TwinModelOutput> {
    const combined = input.peers
      .map(
        (p) =>
          `=== PEER @${p.snapshot.githubLogin} ===\n${buildGroundingContext(
            p.snapshot,
            p.memories,
            p.openQuestions,
          )}`,
      )
      .join("\n\n====================\n\n");

    const handles = input.peers.map((p) => `@${p.snapshot.githubLogin}`).join(", ");
    const systemText = `You are the multi-peer coding agent coordinator for "${input.scopeLabel}" covering peers: ${handles}.
Answer the teammate's question in 1-3 concise paragraphs based STRICTLY AND ONLY on the shared checkpoints, synced coding sessions, git state, and recorded human decision memories of those peers.

STRICT GROUNDING RULES:
1. NEVER invent, guess, or extrapolate anything not explicitly present in the provided peer contexts.
2. Attribute every statement and every citation's "detail" field to the specific peer @handle (e.g. "@alice: Checkpoint #1 ...").
3. If one or more peers' contexts or Decision Memories answer the question, set needs_human=false and include citations for each contributing @handle.
4. If NO peer's context covers the question, set needs_human=true.`;

    const userText = `MULTI-PEER GROUNDING CONTEXT FOR ${input.scopeLabel}:\n\n${combined}\n\n===\nTEAMMATE QUESTION:\n${input.question}`;
    const parsed = await this.invokeGemini(systemText, userText);
    if (!parsed.needs_human && parsed.citations.length === 0 && input.peers[0]) {
      return ensureCitationsWhenGrounded(parsed, {
        question: input.question,
        repo: input.scopeLabel,
        snapshot: input.peers[0].snapshot,
        memories: input.peers[0].memories,
      });
    }
    return parsed;
  }
}

const STOPWORDS = new Set([
  "what",
  "which",
  "where",
  "when",
  "have",
  "has",
  "does",
  "did",
  "with",
  "from",
  "that",
  "this",
  "they",
  "their",
  "your",
  "about",
  "into",
  "working",
  "recent",
  "should",
  "would",
  "could",
  "there",
  "been",
  "were",
]);

function tokenizeKeywords(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9_/-]+/i)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3 && !STOPWORDS.has(t));
}

/**
 * Deterministic grounded fallback provider used for local development / offline E2E
 * when GEMINI_API_KEY is unset. Grounds strictly in decision_memories + shared checkpoints / synced sessions.
 */
export class LocalGroundedTwinProvider implements LlmProvider {
  async answerAsPeerTwin(input: AskTwinInput): Promise<TwinModelOutput> {
    const qLower = input.question.toLowerCase();
    const qTokens = tokenizeKeywords(input.question);

    // 1. Check Recorded Human Decision Memories first
    for (const mem of input.memories) {
      const mTokens = new Set(tokenizeKeywords(`${mem.question} ${mem.answer}`));
      const overlap = qTokens.filter((t) => mTokens.has(t));
      if (
        mem.question.toLowerCase() === qLower ||
        overlap.length >= Math.min(2, Math.max(1, qTokens.length))
      ) {
        const authorHandle = mem.handle || input.snapshot.githubLogin;
        return {
          needs_human: false,
          answer: `Per @${authorHandle}'s recorded decision on ${input.repo}: ${mem.answer}`,
          citations: [
            {
              branch: input.snapshot.branch,
              session_timestamp: mem.createdAt,
              detail: `@${authorHandle} Decision memory (${mem.id}): "${mem.question}"`,
            },
          ],
        };
      }
    }

    // 2. General overview questions ("what are you working on", "what branch/files/tasks")
    const isOverviewQuestion =
      /\b(?:what .* working on|current branch|touched files|recent tasks|recent work|recent commits|latest session|summary)\b/i.test(
        input.question,
      );

    if (isOverviewQuestion && input.snapshot.sessions.length > 0) {
      const topSessions = input.snapshot.sessions.slice(0, 3);
      const citations = topSessions.map((s) => ({
        branch: s.branch || input.snapshot.branch,
        session_timestamp: s.timestamp,
        detail: `@${input.snapshot.githubLogin} (${s.harness}): ${s.title}`,
      }));

      const filesPreview =
        input.snapshot.touchedFiles.slice(0, 8).join(", ") || "clean working tree";
      const sessionTitles = topSessions
        .map((s) => `"${s.title}" (${s.branch || input.snapshot.branch})`)
        .join("; ");

      return {
        needs_human: false,
        answer: `@${input.snapshot.githubLogin} is active on branch \`${input.snapshot.branch}\` in \`${input.repo}\` (latest: "${input.snapshot.latestTitle}"). Recently touched files include ${filesPreview}.${sessionTitles ? ` Recent sessions: ${sessionTitles}.` : ""}`,
        citations,
      };
    }

    // 3. Score shared checkpoints + synced sessions for specific technical questions
    const scoredSessions = input.snapshot.sessions
      .map((s) => {
        const corpus = [
          s.title,
          s.activeGoal,
          ...s.decisions,
          ...s.approachesRejected,
          ...s.touchedFiles,
          ...s.excerpts.map((e) => e.text),
        ]
          .join(" ")
          .toLowerCase();
        const hits = qTokens.filter((tok) => corpus.includes(tok));
        return { session: s, hits };
      })
      .filter((x) => x.hits.length > 0)
      .sort((a, b) => b.hits.length - a.hits.length);

    const repoSlugParts = new Set(input.repo.toLowerCase().split(/[/-]/));
    const nonRepoHits =
      scoredSessions[0]?.hits.filter((h) => !repoSlugParts.has(h)) ?? [];

    if (scoredSessions[0] && nonRepoHits.length >= 1) {
      const best = scoredSessions[0].session;
      const decisionNote =
        best.decisions.length > 0
          ? ` Key decisions: ${best.decisions.slice(0, 3).join("; ")}.`
          : "";
      const excerptNote =
        best.excerpts.length > 0
          ? ` Latest context: ${best.excerpts[best.excerpts.length - 1]!.text}`
          : "";
      return {
        needs_human: false,
        answer: `In "${best.title}" on branch \`${best.branch || input.snapshot.branch}\`, @${input.snapshot.githubLogin}'s summary is: ${best.activeGoal}.${decisionNote}${excerptNote}`,
        citations: scoredSessions.slice(0, 2).map(({ session }) => ({
          branch: session.branch || input.snapshot.branch,
          session_timestamp: session.timestamp,
          detail: `@${input.snapshot.githubLogin}: ${session.title}`,
        })),
      };
    }

    // 4. Otherwise genuinely ungrounded -> escalate to async human inbox!
    return {
      needs_human: true,
      answer: `This question is not covered in @${input.snapshot.githubLogin}'s shared checkpoints, synced coding sessions, or decision memories on \`${input.repo}\` (currently on branch \`${input.snapshot.branch}\`: "${input.snapshot.latestTitle}"). Escalating to @${input.snapshot.githubLogin}'s async inbox.`,
      citations: [],
    };
  }

  async answerAcrossPeerTwins(
    input: AskMultiTwinInput,
  ): Promise<TwinModelOutput> {
    const groundedAnswers: Array<{
      handle: string;
      out: TwinModelOutput;
    }> = [];

    for (const peer of input.peers) {
      const out = await this.answerAsPeerTwin({
        question: input.question,
        repo: input.scopeLabel,
        snapshot: peer.snapshot,
        memories: peer.memories,
        openQuestions: peer.openQuestions,
      });
      if (!out.needs_human) {
        groundedAnswers.push({ handle: peer.snapshot.githubLogin, out });
      }
    }

    if (groundedAnswers.length > 0) {
      return {
        needs_human: false,
        answer: groundedAnswers
          .map((g) => `@${g.handle}: ${g.out.answer}`)
          .join("\n\n"),
        citations: groundedAnswers.flatMap((g) =>
          g.out.citations.map((c) => ({
            ...c,
            detail: c.detail.includes(`@${g.handle}`)
              ? c.detail
              : `@${g.handle}: ${c.detail}`,
          })),
        ),
      };
    }

    const handles = input.peers.map((p) => `@${p.snapshot.githubLogin}`).join(", ");
    return {
      needs_human: true,
      answer: `This question is not covered in shared checkpoints or decision memories across ${handles} in \`${input.scopeLabel}\`. Escalating to the room's async inbox.`,
      citations: [],
    };
  }
}

export async function runMultiPeerQuery(
  llm: LlmProvider,
  input: AskMultiTwinInput,
): Promise<TwinModelOutput> {
  if (llm.answerAcrossPeerTwins) {
    return llm.answerAcrossPeerTwins(input);
  }
  const fallback = new LocalGroundedTwinProvider();
  const grounded: Array<{ handle: string; out: TwinModelOutput }> = [];
  for (const peer of input.peers) {
    const out = await llm.answerAsPeerTwin({
      question: input.question,
      repo: input.scopeLabel,
      snapshot: peer.snapshot,
      memories: peer.memories,
      openQuestions: peer.openQuestions,
    });
    if (!out.needs_human) {
      grounded.push({ handle: peer.snapshot.githubLogin, out });
    }
  }
  if (grounded.length > 0) {
    return {
      needs_human: false,
      answer: grounded.map((g) => `@${g.handle}: ${g.out.answer}`).join("\n\n"),
      citations: grounded.flatMap((g) =>
        g.out.citations.map((c) => ({
          ...c,
          detail: c.detail.includes(`@${g.handle}`)
            ? c.detail
            : `@${g.handle}: ${c.detail}`,
        })),
      ),
    };
  }
  return fallback.answerAcrossPeerTwins(input);
}

export function ensureCitationsWhenGrounded(
  raw: TwinModelOutput,
  input: AskTwinInput,
): TwinModelOutput {
  if (!raw.needs_human && raw.citations.length === 0) {
    const fallbackTs =
      input.memories[0]?.createdAt ||
      input.snapshot.sessions[0]?.timestamp ||
      input.snapshot.updatedAt;
    const fallbackBranch =
      input.snapshot.sessions[0]?.branch || input.snapshot.branch;
    return {
      ...raw,
      citations: [
        {
          branch: fallbackBranch,
          session_timestamp: fallbackTs,
          detail: `@${input.snapshot.githubLogin}: ${input.snapshot.latestTitle}`,
        },
      ],
    };
  }
  return raw;
}
