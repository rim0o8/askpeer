import fs from "node:fs";
import path from "node:path";
import type { HarnessName } from "./types.js";

export interface HarnessInstallAction {
  harness: HarnessName;
  filePath: string;
  description: string;
}

export function renderSkillMarkdown(baseUrl: string): string {
  return `---
name: askpeer
description: Ask a teammate's coding agent about their branch, uncommitted work, or recent architectural decisions without interrupting them, and check or answer async peer questions in your inbox.
---

# askpeer — Ask Your Teammate's Coding Agent

Use the \`askpeer\` MCP server tools (\`peers\`, \`ask\`, \`inbox\`) whenever:
- You are about to touch files a teammate may also be editing
- You want context on why a teammate structured an API, schema, or branch a certain way
- The user says "ask @teammate ...", "what is @teammate working on?", or "check my askpeer inbox"

## Available MCP Tools (3 tools)

1. \`peers(repo: "owner/repo")\`
   Lists teammates who have synced coding agent sessions on \`owner/repo\`, including current branch, touched files, and latest session title.
2. \`ask(to: "@username", question: "...", repo: "owner/repo")\`
   Queries \`@username\`'s synced agent twin for a grounded answer with branch + session timestamp citations in ~2 seconds. If undecided in their sessions, \`askpeer\` queues an async inbox question (` + "`needs_human: true`" + `) without pinging them on Slack.
3. \`inbox(action: "list" | "reply", question_id?: "...", answer?: "...")\`
   Lists open questions from teammates or records an answer that becomes durable decision memory for future \`ask\` calls.

## Keeping Your Snapshot Fresh

Run \`askpeer sync\` from your repository root anytime to publish a locally secret-redacted summary of your recent coding sessions. Full setup guide: ${baseUrl}/llms.txt
`;
}

export function renderCursorRuleMdc(baseUrl: string): string {
  return `---
description: Query teammates' coding agents via askpeer MCP (peers, ask, inbox) without interrupting their flow
alwaysApply: true
---

# askpeer Integration

When collaborating on a shared GitHub repository (` + "`owner/repo`" + `), use the \`askpeer\` MCP tools:
- \`peers(repo)\` — check active branches and touched files across teammates before making conflicting edits.
- \`ask(to, question, repo)\` — ask \`@username\`'s coding agent twin grounded questions with session + branch citations.
- \`inbox(action, question_id?, answer?)\` — list and reply to escalated teammate questions (replies save as durable decision memories).

Docs & agent bootstrap: ${baseUrl}/llms.txt
`;
}

function readJsonObject(filePath: string): Record<string, unknown> {
  if (!fs.existsSync(filePath)) return {};
  const raw = fs.readFileSync(filePath, "utf8").trim();
  if (!raw) return {};
  const parsed = JSON.parse(raw) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {};
  }
  return { ...(parsed as Record<string, unknown>) };
}

function writeFileAtomically(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, "utf8");
}

export function upsertCodexTomlMcp(
  existingToml: string,
  mcpUrl: string,
  token: string,
): string {
  const sectionBlock = [
    "[mcp_servers.askpeer]",
    `url = ${JSON.stringify(mcpUrl)}`,
    `http_headers = { "Authorization" = ${JSON.stringify(`Bearer ${token}`)} }`,
  ].join("\n");

  const sectionRegex =
    /(?:^|\n)\[mcp_servers\.askpeer\][^\n]*\n[\s\S]*?(?=\n\[[^\]]+\]|\s*$)/;

  if (sectionRegex.test(existingToml)) {
    return existingToml.replace(sectionRegex, (match) => {
      const leadingNewline = match.startsWith("\n") ? "\n" : "";
      return `${leadingNewline}${sectionBlock}`;
    }).replace(/\s*$/, "\n");
  }

  const trimmed = existingToml.trimEnd();
  if (!trimmed) {
    return `${sectionBlock}\n`;
  }
  return `${trimmed}\n\n${sectionBlock}\n`;
}

export function detectHarnesses(
  homeDir: string,
  requested?: HarnessName[],
): HarnessName[] {
  if (requested && requested.length > 0) {
    return [...new Set(requested)];
  }

  const detected: HarnessName[] = [];
  if (
    fs.existsSync(path.join(homeDir, ".claude")) ||
    fs.existsSync(path.join(homeDir, ".claude.json"))
  ) {
    detected.push("claude");
  }
  if (fs.existsSync(path.join(homeDir, ".codex"))) {
    detected.push("codex");
  }
  if (fs.existsSync(path.join(homeDir, ".cursor"))) {
    detected.push("cursor");
  }
  if (fs.existsSync(path.join(homeDir, ".gemini"))) {
    detected.push("gemini");
  }

  // Default to claude, codex, cursor if fresh environment with none created yet
  if (detected.length === 0) {
    return ["claude", "codex", "cursor"];
  }
  return detected;
}

export function configureHarnesses(opts: {
  homeDir: string;
  baseUrl: string;
  token: string;
  harnesses?: HarnessName[];
  noHooks?: boolean;
  dryRun?: boolean;
}): HarnessInstallAction[] {
  const targets = detectHarnesses(opts.homeDir, opts.harnesses);
  const mcpUrl = `${opts.baseUrl.replace(/\/+$/, "")}/mcp`;
  const authHeader = `Bearer ${opts.token}`;
  const skillMd = renderSkillMarkdown(opts.baseUrl);
  const actions: HarnessInstallAction[] = [];

  for (const harness of targets) {
    if (harness === "claude") {
      // 1. ~/.claude.json MCP server
      const claudeJsonPath = path.join(opts.homeDir, ".claude.json");
      const claudeObj = readJsonObject(claudeJsonPath);
      const mcpServers =
        claudeObj.mcpServers && typeof claudeObj.mcpServers === "object"
          ? { ...(claudeObj.mcpServers as Record<string, unknown>) }
          : {};
      mcpServers.askpeer = {
        type: "http",
        url: mcpUrl,
        headers: {
          Authorization: authHeader,
        },
      };
      claudeObj.mcpServers = mcpServers;
      if (!opts.dryRun) {
        writeFileAtomically(claudeJsonPath, `${JSON.stringify(claudeObj, null, 2)}\n`);
      }
      actions.push({
        harness: "claude",
        filePath: claudeJsonPath,
        description: "Registered askpeer HTTP MCP server in ~/.claude.json",
      });

      // 2. ~/.claude/skills/askpeer/SKILL.md
      const claudeSkillPath = path.join(
        opts.homeDir,
        ".claude",
        "skills",
        "askpeer",
        "SKILL.md",
      );
      if (!opts.dryRun) {
        writeFileAtomically(claudeSkillPath, skillMd);
      }
      actions.push({
        harness: "claude",
        filePath: claudeSkillPath,
        description: "Installed askpeer skill at ~/.claude/skills/askpeer/SKILL.md",
      });

      // 3. ~/.claude/settings.json non-blocking Stop hook
      if (!opts.noHooks) {
        const settingsPath = path.join(opts.homeDir, ".claude", "settings.json");
        const settingsObj = readJsonObject(settingsPath);
        const hooksObj =
          settingsObj.hooks && typeof settingsObj.hooks === "object"
            ? { ...(settingsObj.hooks as Record<string, unknown>) }
            : {};
        const stopArr = Array.isArray(hooksObj.Stop)
          ? [...(hooksObj.Stop as Array<Record<string, unknown>>)]
          : [];

        const syncCommand = "askpeer sync --quiet || true";
        const hookEntry = {
          hooks: [
            {
              type: "command",
              command: syncCommand,
              timeout: 15,
            },
          ],
        };

        const existingIdx = stopArr.findIndex((item) => {
          const inner = Array.isArray(item?.hooks)
            ? (item.hooks as Array<Record<string, unknown>>)
            : [];
          return inner.some(
            (h) => typeof h.command === "string" && h.command.includes("askpeer sync"),
          );
        });

        if (existingIdx >= 0) {
          stopArr[existingIdx] = hookEntry;
        } else {
          stopArr.push(hookEntry);
        }

        hooksObj.Stop = stopArr;
        settingsObj.hooks = hooksObj;
        if (!opts.dryRun) {
          writeFileAtomically(settingsPath, `${JSON.stringify(settingsObj, null, 2)}\n`);
        }
        actions.push({
          harness: "claude",
          filePath: settingsPath,
          description: "Configured non-blocking Stop hook (`askpeer sync --quiet`) in ~/.claude/settings.json",
        });
      }
    }

    if (harness === "codex") {
      const codexTomlPath = path.join(opts.homeDir, ".codex", "config.toml");
      const existingToml = fs.existsSync(codexTomlPath)
        ? fs.readFileSync(codexTomlPath, "utf8")
        : "";
      const nextToml = upsertCodexTomlMcp(existingToml, mcpUrl, opts.token);
      if (!opts.dryRun) {
        writeFileAtomically(codexTomlPath, nextToml);
      }
      actions.push({
        harness: "codex",
        filePath: codexTomlPath,
        description: "Registered [mcp_servers.askpeer] in ~/.codex/config.toml",
      });

      const codexSkillPath = path.join(
        opts.homeDir,
        ".codex",
        "skills",
        "askpeer",
        "SKILL.md",
      );
      if (!opts.dryRun) {
        writeFileAtomically(codexSkillPath, skillMd);
      }
      actions.push({
        harness: "codex",
        filePath: codexSkillPath,
        description: "Installed askpeer skill at ~/.codex/skills/askpeer/SKILL.md",
      });
    }

    if (harness === "cursor") {
      const cursorMcpPath = path.join(opts.homeDir, ".cursor", "mcp.json");
      const cursorObj = readJsonObject(cursorMcpPath);
      const mcpServers =
        cursorObj.mcpServers && typeof cursorObj.mcpServers === "object"
          ? { ...(cursorObj.mcpServers as Record<string, unknown>) }
          : {};
      mcpServers.askpeer = {
        url: mcpUrl,
        headers: {
          Authorization: authHeader,
        },
      };
      cursorObj.mcpServers = mcpServers;
      if (!opts.dryRun) {
        writeFileAtomically(cursorMcpPath, `${JSON.stringify(cursorObj, null, 2)}\n`);
      }
      actions.push({
        harness: "cursor",
        filePath: cursorMcpPath,
        description: "Registered askpeer MCP server in ~/.cursor/mcp.json",
      });

      const cursorRulePath = path.join(
        opts.homeDir,
        ".cursor",
        "rules",
        "askpeer.mdc",
      );
      if (!opts.dryRun) {
        writeFileAtomically(cursorRulePath, renderCursorRuleMdc(opts.baseUrl));
      }
      actions.push({
        harness: "cursor",
        filePath: cursorRulePath,
        description: "Installed Cursor rule at ~/.cursor/rules/askpeer.mdc",
      });
    }

    if (harness === "gemini") {
      const geminiSettingsPath = path.join(opts.homeDir, ".gemini", "settings.json");
      const geminiObj = readJsonObject(geminiSettingsPath);
      const mcpServers =
        geminiObj.mcpServers && typeof geminiObj.mcpServers === "object"
          ? { ...(geminiObj.mcpServers as Record<string, unknown>) }
          : {};
      mcpServers.askpeer = {
        httpUrl: mcpUrl,
        headers: {
          Authorization: authHeader,
        },
      };
      geminiObj.mcpServers = mcpServers;
      if (!opts.dryRun) {
        writeFileAtomically(geminiSettingsPath, `${JSON.stringify(geminiObj, null, 2)}\n`);
      }
      actions.push({
        harness: "gemini",
        filePath: geminiSettingsPath,
        description: "Registered askpeer MCP server in ~/.gemini/settings.json",
      });

      const geminiSkillPath = path.join(
        opts.homeDir,
        ".gemini",
        "skills",
        "askpeer",
        "SKILL.md",
      );
      if (!opts.dryRun) {
        writeFileAtomically(geminiSkillPath, skillMd);
      }
      actions.push({
        harness: "gemini",
        filePath: geminiSkillPath,
        description: "Installed askpeer skill at ~/.gemini/skills/askpeer/SKILL.md",
      });
    }
  }

  return actions;
}
