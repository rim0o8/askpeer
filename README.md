# askpeer

**Ask your teammate's coding agent, without interrupting them.**

`askpeer` gives every engineer on a shared GitHub repository an always-available, strictly grounded coding-agent twin backed by a **100% runtime-portable Hono Streamable HTTP MCP server** (`/mcp`) and an **open-source MIT CLI** (`packages/cli`) that scrubs secrets locally before anything leaves your laptop.

## Agent One-Liner

Paste into Claude Code, Codex, Cursor, or Gemini CLI:

```text
set up askpeer — https://askpeer.dev/llms.txt
```

Or run directly in your terminal:

```bash
npx askpeer@latest init
askpeer sync
```

## Monorepo Layout

| Package | Description |
| --- | --- |
| `packages/cli` | Open-source MIT CLI (`askpeer`, ESM `./bin/askpeer.js`): zero-friction GitHub login (`gh auth token` + Device Flow fallback), idempotent MCP/skill/hook setup across Claude Code, Codex, Cursor, and Gemini CLI, session parsers, and mandatory local secret redaction. |
| `apps/server` | Runtime-portable Hono server (`@askpeer/server`, Web Standard Fetch + Web Crypto API): runs identically on **Cloudflare Workers** (`export default worker` + D1 SQLite/FTS5 adapter) and **Node.js / Google Cloud Run** (`@hono/node-server`), serving `/mcp`, `/api/v1/*`, `/llms.txt`, and the English landing page (`/`). |

## MCP Surface (Exactly 3 Tools)

1. **`peers(repo)`** — Lists synced collaborators on `owner/repo` with active branch, touched files, latest session summary title, and timestamp.
2. **`ask(to, question, repo)`** — Answers in ~2s from `@to`'s synced coding sessions, git state, and decision memories (Gemini 2.5 Flash via `LlmProvider`) with session timestamp + branch citations. Queues an async `inbox` item (`needs_human: true`) only when genuinely undecided.
3. **`inbox(action, question_id?, answer?)`** — Lists open teammate questions or records a reply into durable `decision_memories` so subsequent `ask` calls resolve immediately.

## Security & Privacy

- **Local-First Redaction**: `packages/cli/src/redact.ts` scrubs `.env` assignments, API keys (`sk-`, `sk-ant-`, `ghp_`, `github_pat_`, `AIza`, `xoxb-`, `AKIA...`), Bearer/JWT tokens, PEM private keys, credentialed URLs, and high-entropy secrets to `[REDACTED]` before network transmission (`askpeer sync --dry-run` previews the exact JSON payload locally).
- **Zero-Admin GitHub Repo Isolation**: Access is verified directly against GitHub repository permissions (`pull` on private repos; collaborator/push/maintain/admin/triage on public repos so random GitHub users cannot read maintainers' coding sessions).
- **Web Crypto AES-256-GCM at Rest**: GitHub tokens are encrypted with Web Crypto `AES-GCM` (`ASKPEER_ENCRYPTION_KEY`); `askpeer` API tokens (`ap_...`) are stored strictly as SHA-256 hashes.

## Development

```bash
pnpm install
pnpm build
pnpm test
pnpm dev   # Starts portable Hono server locally on http://127.0.0.1:8787
```

## License

MIT — see [LICENSE](./LICENSE).
