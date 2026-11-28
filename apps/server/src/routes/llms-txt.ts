import { DEFAULT_CANONICAL_BASE_URL } from "../lib/github.js";

export function renderLlmsTxt(baseUrl: string): string {
  const needsBaseUrlFlag = baseUrl !== DEFAULT_CANONICAL_BASE_URL;
  const baseFlag = needsBaseUrlFlag ? ` --base-url ${baseUrl}` : "";
  const mcpUrl = `${baseUrl}/mcp`;

  return `# askpeer v0.2 — Ask your teammate's coding agent, without interrupting them.

> Zero-CLI Pure Remote MCP (${mcpUrl}) + 1-click OAuth 2.1 browser auth + 6-digit Peer Session pairing codes.

## Primary Setup: Zero-CLI Pure Remote MCP (10 Seconds)

Register \`${mcpUrl}\` in your coding agent — no CLI, no GitHub account, and no shared git repository required:

### Claude Code
\`\`\`bash
claude mcp add --transport http askpeer ${mcpUrl}
\`\`\`

### Codex
\`\`\`bash
codex mcp add askpeer --url ${mcpUrl}
\`\`\`

### Cursor / Orca / Windsurf / Generic Streamable HTTP MCP (\`mcp.json\`)
\`\`\`json
{
  "mcpServers": {
    "askpeer": {
      "url": "${mcpUrl}"
    }
  }
}
\`\`\`

When your agent first connects to \`${mcpUrl}\`, your browser opens \`${baseUrl}/oauth/authorize\` (OAuth 2.1 + PKCE \`S256\`):
1. Enter your \`@handle\` (e.g. \`@yuri\`) and click **Authorize Agent** (3 seconds; returning visits are 1-click **Authorize as @handle**).
2. Pair with a teammate in 10 seconds:
   - Peer A tells their agent: *"Create an askpeer session"* -> calls \`session(action: "create", name: "...")\` -> returns a **6-digit pairing code** (e.g. \`482-910\`) and share page \`${baseUrl}/join/482-910\`.
   - Peer B tells their agent: *"Join askpeer session 482-910"* -> calls \`session(action: "join", code: "482-910")\`.

---

## The 5 MCP Tools (\`${mcpUrl}\`)

1. \`session(action: "create" | "join" | "status" | "list" | "leave", code?: "482-910", name?: "...", session_id?: "...")\`
   Creates or joins a Server-Side Peer Session Room (backed by Cloudflare Durable Objects + D1) and sets it as your active default session. Code inputs like \`"482-910"\`, \`"482 910"\`, and \`"482910"\` all work identically.

2. \`share(summary: "...", decisions?: [...], open_questions?: [...], files?: [...], branch?: "...", title?: "...", session_id?: "...", repo?: "owner/repo")\`
   Publishes a server-side context checkpoint to your active Room (or \`owner/repo\`) with **mandatory server-side secret scrubbing** (\`[REDACTED]\`). Call \`share\` proactively whenever architectural decisions, schemas, or key files change!

3. \`peers(session_id?: "...", repo?: "owner/repo")\`
   Lists members in your active Room (when \`session_id\` and \`repo\` are omitted) or collaborators on \`owner/repo\`, with \`@handle\`, live \`online\` status, \`last_seen_at\`, active branch, files, and latest \`share\` / \`sync\` summary.

4. \`ask(question: "...", to?: "@handle" | "@all", session_id?: "...", repo?: "owner/repo")\`
   Synthesizes a grounded answer with citations via Gemini Flash in ~2s over \`share\` checkpoints, CLI \`sync\` sessions, and Decision Memories:
   - **2-Peer Auto-Target**: In a 2-person Room, omit \`to\`, \`session_id\`, and \`repo\` — \`ask(question: "...")\` automatically queries the other peer!
   - **Multi-Peer**: Pass \`to: "@all"\` (or omit \`to\` in a 3+ member Room) to query across all peers with \`@handle\`-attributed citations.
   - **Anti-Hallucination Escalation**: If undecided/ungrounded, returns \`needs_human: true\` and files a pending question in the Room/Repo \`inbox\`.

5. \`inbox(action: "list" | "reply", question_id?: "q_...", answer?: "...", session_id?: "...", repo?: "owner/repo")\`
   Lists pending peer questions or records a secret-scrubbed reply into persistent Decision Memory so future \`ask\` calls answer immediately.
   - Whenever any tool response appends \`[Notice: You have N pending peer question(s) in askpeer inbox]\`, run \`inbox(action: "list")\` and help your user reply!

---

## Optional Local CLI Hook (Auto-sync coding sessions & Git repos)

100% compatible with v0.1 \`Bearer ap_...\` tokens, \`askpeer sync\` background hooks, and GitHub \`owner/repo\` collaborator auto-rooms:

\`\`\`bash
curl -fsSL ${baseUrl}/install.sh | sh
\`\`\`

Or via \`npx\`:

\`\`\`bash
npx askpeer@latest init${baseFlag}
npx askpeer@latest sync --dry-run${baseFlag}
npx askpeer@latest sync${baseFlag}
\`\`\`

## Security Guarantees
- **Mandatory Secret Scrubbing (Server + CLI)**: \`.env\` assignments, OpenAI/Anthropic/Google/AWS/GitHub/Slack/Stripe keys, Bearer/\`ap_...\` tokens, JWTs, PEM private keys, credentialed URLs, and high-entropy secrets are masked as \`[REDACTED]\` before persistence.
- **OAuth 2.1 + Anti-Hijack Handles**: Dynamic Client Registration (RFC 7591), PKCE \`S256\`, signed \`HttpOnly\` session cookies, and SHA-256 hashed \`ap_rec_...\` Recovery Keys prevent unauthorized handle takeover.
`;
}
