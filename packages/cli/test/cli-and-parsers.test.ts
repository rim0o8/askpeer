import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";
import { resolveBaseUrl } from "../src/config.js";
import { parseGitRemoteToRepo } from "../src/git.js";
import { configureHarnesses } from "../src/harnesses.js";
import {
   encodeClaudeProjectPath,
  parseClaudeJsonlContent,
  parseCodexJsonlContent,
  parseCursorTranscriptContent,
} from "../src/sessions.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const d of tempDirs.splice(0)) {
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe("git remote normalization", () => {
  it("normalizes SSH and HTTPS GitHub URLs to owner/repo", () => {
    expect(parseGitRemoteToRepo("git@github.com:hexis-ltd/foundry.git")).toBe(
      "hexis-ltd/foundry",
    );
    expect(parseGitRemoteToRepo("ssh://git@github.com/rim0o8/askpeer.git")).toBe(
      "rim0o8/askpeer",
    );
    expect(parseGitRemoteToRepo("https://github.com/rim0o8/askpeer.git")).toBe(
      "rim0o8/askpeer",
    );
    expect(parseGitRemoteToRepo("https://ghp_xxx@github.com/acme/web-app/")).toBe(
      "acme/web-app",
    );
    expect(resolveBaseUrl()).toBe("https://askpeer.dev");
  });
});

describe("session parsers (Claude Code, Codex, Cursor)", () => {
  it("parses Claude Code JSONL transcripts with decisions and touched files", () => {
    const cwd = "/tmp/acme-api";
    const jsonl = [
      JSON.stringify({
        type: "ai-title",
        aiTitle: "Migrate rate limiter to sliding window",
        sessionId: "sess-claude-1",
      }),
      JSON.stringify({
        type: "user",
        sessionId: "sess-claude-1",
        timestamp: "2026-11-27T05:00:00.000Z",
        gitBranch: "feat/ratelimit",
        message: {
          role: "user",
          content: "Switch the API rate limiter to sliding window counters.",
        },
      }),
      JSON.stringify({
        type: "assistant",
        sessionId: "sess-claude-1",
        timestamp: "2026-11-27T05:01:10.000Z",
        gitBranch: "feat/ratelimit",
        message: {
          role: "assistant",
          content: [
            {
              type: "tool_use",
              name: "Edit",
              input: { file_path: "/tmp/acme-api/src/ratelimit.ts" },
            },
            {
              type: "text",
              text: "We decided to use sliding window counters instead of fixed buckets to prevent boundary bursts. Rejected Lua token bucket due to extra round-trips.",
            },
          ],
        },
      }),
    ].join("\n");

    const summary = parseClaudeJsonlContent(jsonl, "fallback", cwd);
    expect(summary).not.toBeNull();
    expect(summary?.harness).toBe("claude");
    expect(summary?.title).toBe("Migrate rate limiter to sliding window");
    expect(summary?.branch).toBe("feat/ratelimit");
    expect(summary?.touchedFiles).toContain("src/ratelimit.ts");
    expect(summary?.decisions.length).toBeGreaterThan(0);
    expect(summary?.approachesRejected.length).toBeGreaterThan(0);
  });

  it("parses Codex JSONL transcripts filtered by cwd/repo", () => {
    const jsonl = [
      JSON.stringify({
        timestamp: "2026-11-27T06:00:00.000Z",
        type: "session_meta",
        payload: {
          id: "codex-sess-42",
          cwd: "/tmp/acme-api",
          git: {
            branch: "fix/webhook-retry",
            repository_url: "git@github.com:acme/api.git",
          },
        },
      }),
      JSON.stringify({
        timestamp: "2026-11-27T06:00:05.000Z",
        type: "response_item",
        payload: {
          type: "message",
          role: "user",
          content: [{ type: "input_text", text: "Add exponential backoff to webhook sender" }],
        },
      }),
      JSON.stringify({
        timestamp: "2026-11-27T06:00:25.000Z",
        type: "response_item",
        payload: {
          type: "custom_tool_call",
          input: "*** Begin Patch\n*** Update File: src/webhooks/sender.ts\n*** End Patch",
        },
      }),
      JSON.stringify({
        timestamp: "2026-11-27T06:00:30.000Z",
        type: "response_item",
        payload: {
          type: "message",
          role: "assistant",
          content: [
            {
              type: "output_text",
              text: "Implemented jittered exponential backoff in src/webhooks/sender.ts.",
            },
          ],
        },
      }),
    ].join("\n");

    expect(
      parseCodexJsonlContent(jsonl, "fallback", { repo: "other/repo" }),
    ).toBeNull();

    const matched = parseCodexJsonlContent(jsonl, "fallback", { repo: "acme/api" });
    expect(matched).not.toBeNull();
    expect(matched?.harness).toBe("codex");
    expect(matched?.branch).toBe("fix/webhook-retry");
    expect(matched?.touchedFiles).toContain("src/webhooks/sender.ts");
  });

  it("parses Cursor transcripts", () => {
    const transcript = `user: Refactor billing webhook handler\nassistant: Decided to validate Stripe signatures before parsing JSON body.`;
    const parsed = parseCursorTranscriptContent(
      transcript,
      "cursor-1",
      "2026-11-27T06:10:00.000Z",
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.harness).toBe("cursor");
    expect(parsed?.title).toContain("Refactor billing webhook handler");
  });
});

describe("idempotent harness configuration & CLI E2E in isolated temp dirs", () => {
  it("preserves existing user settings across Claude, Codex, Cursor, and Gemini CLI idempotently", () => {
    const fakeHome = makeTempDir("askpeer-home-");

    // Seed existing settings across all 4 harnesses
    fs.writeFileSync(
      path.join(fakeHome, ".claude.json"),
      JSON.stringify({
        theme: "dark",
        mcpServers: { existingTool: { type: "http", url: "https://example.com/mcp" } },
      }),
    );
    fs.mkdirSync(path.join(fakeHome, ".claude"), { recursive: true });
    fs.writeFileSync(
      path.join(fakeHome, ".claude", "settings.json"),
      JSON.stringify({
        hooks: {
          Stop: [{ hooks: [{ type: "command", command: "echo existing-hook" }] }],
        },
      }),
    );
    fs.mkdirSync(path.join(fakeHome, ".codex"), { recursive: true });
    fs.writeFileSync(
      path.join(fakeHome, ".codex", "config.toml"),
      `[tui]\ntheme = "dark"\n\n[mcp_servers.other]\nurl = "https://other.io/mcp"\n`,
    );
    fs.mkdirSync(path.join(fakeHome, ".cursor"), { recursive: true });
    fs.writeFileSync(
      path.join(fakeHome, ".cursor", "mcp.json"),
      JSON.stringify({ mcpServers: { github: { command: "npx", args: ["gh-mcp"] } } }),
    );
    fs.mkdirSync(path.join(fakeHome, ".gemini"), { recursive: true });
    fs.writeFileSync(
      path.join(fakeHome, ".gemini", "settings.json"),
      JSON.stringify({ selectedAuthType: "oauth" }),
    );

    // Run twice with updated token to verify idempotency
    configureHarnesses({
      homeDir: fakeHome,
      baseUrl: "https://askpeer.io",
      token: "ap_first_token_1234567890",
    });
    configureHarnesses({
      homeDir: fakeHome,
      baseUrl: "https://askpeer.io",
      token: "ap_second_token_1234567890",
    });

    const claudeJson = JSON.parse(
      fs.readFileSync(path.join(fakeHome, ".claude.json"), "utf8"),
    );
    expect(claudeJson.theme).toBe("dark");
    expect(claudeJson.mcpServers.existingTool.url).toBe("https://example.com/mcp");
    expect(claudeJson.mcpServers.askpeer).toEqual({
      type: "http",
      url: "https://askpeer.io/mcp",
      headers: { Authorization: "Bearer ap_second_token_1234567890" },
    });

    const claudeSettings = JSON.parse(
      fs.readFileSync(path.join(fakeHome, ".claude", "settings.json"), "utf8"),
    );
    // Existing Stop hook preserved + exactly one askpeer Stop hook (no duplicates!)
    expect(claudeSettings.hooks.Stop).toHaveLength(2);

    const codexToml = fs.readFileSync(
      path.join(fakeHome, ".codex", "config.toml"),
      "utf8",
    );
    expect(codexToml).toContain('[mcp_servers.other]');
    expect(codexToml.match(/\[mcp_servers\.askpeer\]/g)).toHaveLength(1);
    expect(codexToml).toContain("ap_second_token_1234567890");

    const cursorMcp = JSON.parse(
      fs.readFileSync(path.join(fakeHome, ".cursor", "mcp.json"), "utf8"),
    );
    expect(cursorMcp.mcpServers.github).toBeDefined();
    expect(cursorMcp.mcpServers.askpeer.url).toBe("https://askpeer.io/mcp");
    expect(
      fs.existsSync(path.join(fakeHome, ".cursor", "rules", "askpeer.mdc")),
    ).toBe(true);

    const geminiSettings = JSON.parse(
      fs.readFileSync(path.join(fakeHome, ".gemini", "settings.json"), "utf8"),
    );
    expect(geminiSettings.selectedAuthType).toBe("oauth");
    expect(geminiSettings.mcpServers.askpeer.httpUrl).toBe("https://askpeer.io/mcp");
    expect(
      fs.existsSync(path.join(fakeHome, ".gemini", "skills", "askpeer", "SKILL.md")),
    ).toBe(true);
  });

  it("writes 0600 config on `askpeer login` and redacts secrets without reading .env contents on `askpeer sync --dry-run`", async () => {
    const fakeHome = makeTempDir("askpeer-cli-home-");
    const fakeConfig = path.join(fakeHome, ".askpeer");
    const fakeRepo = makeTempDir("askpeer-cli-repo-");
    // Resolve realpath so macOS /var -> /private/var matches `git rev-parse --show-toplevel`
    const realRepo = fs.realpathSync(fakeRepo);

    execFileSync("git", ["init", "-b", "feat/secure-sync"], { cwd: realRepo });
    execFileSync("git", ["config", "user.email", "dev@example.com"], { cwd: realRepo });
    execFileSync("git", ["config", "user.name", "Dev"], { cwd: realRepo });
    execFileSync(
      "git",
      ["remote", "add", "origin", "git@github.com:acme/platform.git"],
      { cwd: realRepo },
    );
    fs.writeFileSync(path.join(realRepo, "index.ts"), "export const ok = true;\n");
    execFileSync("git", ["add", "index.ts"], { cwd: realRepo });
    execFileSync("git", ["commit", "-m", "feat: initial platform module"], {
      cwd: realRepo,
    });

    // Add untracked .env with raw secret — must NEVER have its contents read!
    fs.writeFileSync(
      path.join(realRepo, ".env"),
      "SUPER_RAW_UNTRACKED_DOTENV_VALUE=never_read_this_12345\n",
    );

    // Seed a Claude Code session containing a secret API key
    const fakeAntKey = ["sk", "ant", "api03", "secretKeyValue1234567890abcdef"].join("-");
    const fakeGho = ["gho", "mocktoken1234567890abcdef"].join("_");
    const encoded = encodeClaudeProjectPath(realRepo);
    const claudeProjDir = path.join(fakeHome, ".claude", "projects", encoded);
    fs.mkdirSync(claudeProjDir, { recursive: true });
    fs.writeFileSync(
      path.join(claudeProjDir, "s1.jsonl"),
      [
        JSON.stringify({
          type: "user",
          sessionId: "s1",
          timestamp: "2026-11-27T06:15:00.000Z",
          gitBranch: "feat/secure-sync",
          message: {
            role: "user",
            content:
              `Test connection with ${fakeAntKey} and postgres://admin:secretPw@db.internal/prod`,
          },
        }),
      ].join("\n"),
    );

    const logs: string[] = [];
    await runCli(
      [
        "login",
        "--base-url",
        "https://askpeer.test",
        "--home-dir",
        fakeHome,
        "--config-dir",
        fakeConfig,
        "--github-token",
        fakeGho,
      ],
      {
        stdout: (m) => logs.push(m),
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              token: "ap_minted_test_token_1234567890",
              user: {
                githubId: 77,
                githubLogin: "alice",
                displayName: "Alice",
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
      },
    );

    const cfgStat = fs.statSync(path.join(fakeConfig, "config.json"));
    expect(cfgStat.mode & 0o777).toBe(0o600);

    const syncOut: string[] = [];
    await runCli(
      [
        "sync",
        "--dry-run",
        "--cwd",
        realRepo,
        "--home-dir",
        fakeHome,
        "--config-dir",
        fakeConfig,
      ],
      { stdout: (m) => syncOut.push(m) },
    );

    const rawJson = syncOut.join("\n");
    expect(rawJson).not.toContain("never_read_this_12345");
    expect(rawJson).not.toContain("secretKeyValue1234567890abcdef");
    expect(rawJson).not.toContain("secretPw");
    expect(rawJson).toContain("[REDACTED]");

    const parsed = JSON.parse(rawJson);
    expect(parsed.repo).toBe("acme/platform");
    expect(parsed.branch).toBe("feat/secure-sync");
    expect(parsed.sessions).toHaveLength(1);
  });
});
