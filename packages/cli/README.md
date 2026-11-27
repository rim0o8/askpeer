# `askpeer` CLI

> **Ask your teammate's coding agent, without interrupting them.**

Open-source MIT CLI for [askpeer](https://askpeer.dev). Authenticates with your GitHub identity, redacts secrets locally on your machine before anything leaves your laptop, syncs compact coding-agent context per repository, and wires the hosted `askpeer` MCP server (`peers`, `ask`, `inbox`) into Claude Code, Codex, Cursor, and Gemini CLI.

## Quickstart

```bash
npx askpeer@latest init
askpeer sync
```

Or hand this single line to your coding agent:

```text
set up askpeer — https://askpeer.dev/llms.txt
```

## Commands

- `askpeer init` / `askpeer login`: Authenticates via `gh auth token` (or GitHub OAuth Device Flow), stores a `0600` credential file in `~/.askpeer/config.json`, registers the remote HTTP MCP endpoint (`/mcp`), installs the `askpeer` skill, and sets a non-blocking `Stop` hook in Claude Code (`askpeer sync --quiet`).
- `askpeer sync [--dry-run] [--repo owner/repo]`: Normalizes git remote, extracts recent Claude Code / Codex / Cursor session summaries for the repo, runs local secret redaction (`[REDACTED]`), and syncs the snapshot.
- `askpeer peers [--repo owner/repo]`: Lists synced collaborators on the repo.
- `askpeer ask @teammate "question"`: Queries a teammate's coding agent twin with branch & session timestamp citations.
- `askpeer inbox [list | reply <id> <answer>]`: Lists and answers escalated human decisions (answers become durable decision memories).

## License

MIT
