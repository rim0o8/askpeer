import { execFileSync } from "node:child_process";
import path from "node:path";
import {
  callMcpTool,
  loginWithGithubToken,
  pollDeviceFlow,
  postSyncPayload,
  startDeviceFlow,
} from "./api.js";
import {
  readConfig,
  resolveBaseUrl,
  resolvePaths,
  writeConfig,
} from "./config.js";
import { detectGitRepo, getGitState } from "./git.js";
import { configureHarnesses, detectHarnesses } from "./harnesses.js";
import { redactDeep } from "./redact.js";
import { collectRepoSessions } from "./sessions.js";
import type { HarnessName, SyncPayload } from "./types.js";

interface ParsedFlags {
  positional: string[];
  baseUrl?: string;
  configDir?: string;
  homeDir?: string;
  cwd?: string;
  repo?: string;
  harnesses?: HarnessName[];
  githubToken?: string;
  dryRun: boolean;
  noHooks: boolean;
  quiet: boolean;
  json: boolean;
  help: boolean;
}

const VALID_HARNESSES = new Set<HarnessName>([
  "claude",
  "codex",
  "cursor",
  "gemini",
]);

export function parseArgs(argv: string[]): ParsedFlags {
  const out: ParsedFlags = {
    positional: [],
    dryRun: false,
    noHooks: false,
    quiet: false,
    json: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--dry-run") {
      out.dryRun = true;
    } else if (arg === "--no-hooks") {
      out.noHooks = true;
    } else if (arg === "--quiet" || arg === "-q") {
      out.quiet = true;
    } else if (arg === "--json") {
      out.json = true;
    } else if (arg === "--help" || arg === "-h") {
      out.help = true;
    } else if (arg === "--base-url" && argv[i + 1]) {
      out.baseUrl = argv[++i];
    } else if (arg.startsWith("--base-url=")) {
      out.baseUrl = arg.slice("--base-url=".length);
    } else if (arg === "--config-dir" && argv[i + 1]) {
      out.configDir = argv[++i];
    } else if (arg.startsWith("--config-dir=")) {
      out.configDir = arg.slice("--config-dir=".length);
    } else if (arg === "--home-dir" && argv[i + 1]) {
      out.homeDir = argv[++i];
    } else if (arg.startsWith("--home-dir=")) {
      out.homeDir = arg.slice("--home-dir=".length);
    } else if (arg === "--cwd" && argv[i + 1]) {
      out.cwd = argv[++i];
    } else if (arg.startsWith("--cwd=")) {
      out.cwd = arg.slice("--cwd=".length);
    } else if (arg === "--repo" && argv[i + 1]) {
      out.repo = argv[++i];
    } else if (arg.startsWith("--repo=")) {
      out.repo = arg.slice("--repo=".length);
    } else if (arg === "--github-token" && argv[i + 1]) {
      out.githubToken = argv[++i];
    } else if (arg.startsWith("--github-token=")) {
      out.githubToken = arg.slice("--github-token=".length);
    } else if (arg === "--harnesses" && argv[i + 1]) {
      const raw = argv[++i]!;
      out.harnesses = parseHarnessesCsv(raw);
    } else if (arg.startsWith("--harnesses=")) {
      out.harnesses = parseHarnessesCsv(arg.slice("--harnesses=".length));
    } else {
      out.positional.push(arg);
    }
  }

  return out;
}

function parseHarnessesCsv(csv: string): HarnessName[] {
  const list: HarnessName[] = [];
  for (const part of csv.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)) {
    if (!VALID_HARNESSES.has(part as HarnessName)) {
      throw new Error(
        `Unknown harness "${part}". Supported: claude, codex, cursor, gemini`,
      );
    }
    list.push(part as HarnessName);
  }
  return list;
}

function tryReadGhCliToken(): string | null {
  if (process.env.ASKPEER_GITHUB_TOKEN?.trim()) {
    return process.env.ASKPEER_GITHUB_TOKEN.trim();
  }
  try {
    const token = execFileSync("gh", ["auth", "token"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return token || null;
  } catch {
    return null;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function printHelp(stdout: (msg: string) => void): void {
  stdout(`askpeer v0.1.0 — Ask your teammate's coding agent, without interrupting them.

Usage:
  askpeer init [options]                    Authenticate + configure MCP & skill in coding agents
  askpeer login [options]                   Alias for \`askpeer init\`
  askpeer sync [options]                    Redact & sync current repo coding sessions
  askpeer status [options]                  Show current auth, repo, and harness status
  askpeer peers [--repo owner/repo]         List synced teammates on the repo
  askpeer ask <@user> <question...>         Ask a teammate's coding agent twin
  askpeer inbox [list | reply <id> <text>]  Check or answer async peer questions

Options:
  --base-url <url>        Server URL (or ASKPEER_BASE_URL, default: https://askpeer.dev)
  --repo <owner/repo>     Override git remote repository slug
  --cwd <dir>             Target repository working directory
  --harnesses <csv>       Comma-separated harnesses: claude,codex,cursor,gemini
  --no-hooks              Skip installing Claude Code Stop auto-sync hook
  --dry-run               Preview redacted sync payload or harness edits without writing/sending
  --quiet, -q             Suppress non-error output (used by background Stop hooks)
  --config-dir <dir>      Override ~/.askpeer config directory (or ASKPEER_CONFIG_DIR)
  --home-dir <dir>        Override home directory for harness detection
  --json                  Output raw JSON response
`);
}

export interface CliIo {
  stdout?: (msg: string) => void;
  stderr?: (msg: string) => void;
  fetchImpl?: typeof fetch;
}

export function buildRedactedSyncPayload(opts: {
  homeDir: string;
  cwd: string;
  repo: string;
}): SyncPayload {
  const gitState = getGitState(opts.cwd);
  const effectiveCwd = gitState.rootDir || opts.cwd;
  const sessions = collectRepoSessions({
    homeDir: opts.homeDir,
    cwd: effectiveCwd,
    repo: opts.repo,
  });

  const touchedSet = new Set<string>(gitState.touchedFiles);
  for (const s of sessions) {
    for (const f of s.touchedFiles) {
      touchedSet.add(f);
    }
  }

  const latestTitle =
    sessions[0]?.title ||
    gitState.recentCommits[0]?.subject ||
    `Working on branch ${gitState.branch}`;

  const rawPayload: SyncPayload = {
    repo: opts.repo,
    branch: gitState.branch,
    latestTitle,
    touchedFiles: [...touchedSet].slice(0, 50),
    gitStatus: gitState.status,
    recentCommits: gitState.recentCommits,
    sessions,
  };

  // Mandatory local secret redaction BEFORE returning or transmitting!
  return redactDeep(rawPayload);
}

export async function runCli(argv: string[], io?: CliIo): Promise<number> {
  const stdout = io?.stdout ?? ((msg: string) => process.stdout.write(`${msg}\n`));
  const stderr = io?.stderr ?? ((msg: string) => process.stderr.write(`${msg}\n`));
  const fetchImpl = io?.fetchImpl ?? fetch;

  const flags = parseArgs(argv);
  const cmd = flags.positional[0];

  if (flags.help || !cmd || cmd === "help") {
    printHelp(stdout);
    return 0;
  }

  const paths = resolvePaths({
    configDir: flags.configDir,
    homeDir: flags.homeDir,
  });
  const existingConfig = readConfig({
    configDir: flags.configDir,
    homeDir: flags.homeDir,
  });
  const baseUrl = resolveBaseUrl({
    baseUrl: flags.baseUrl,
    config: existingConfig,
  });

  if (cmd === "init" || cmd === "login") {
    let authResult: {
      token: string;
      user: {
        githubId: number;
        githubLogin: string;
        displayName?: string | null;
        avatarUrl?: string | null;
      };
    } | null = null;

    if (flags.dryRun && !flags.githubToken && existingConfig) {
      authResult = {
        token: existingConfig.token,
        user: {
          githubId: existingConfig.githubId ?? 0,
          githubLogin: existingConfig.githubLogin,
          displayName: existingConfig.displayName,
          avatarUrl: existingConfig.avatarUrl,
        },
      };
    }

    if (!authResult) {
      const ghToken = flags.githubToken || tryReadGhCliToken();
      if (ghToken) {
        try {
          authResult = await loginWithGithubToken(baseUrl, ghToken, fetchImpl);
        } catch (err) {
          if (flags.githubToken) {
            throw err;
          }
          stderr(
            `Note: gh CLI token auth did not succeed (${err instanceof Error ? err.message : String(err)}). Trying GitHub Device Flow...`,
          );
        }
      }
    }

    if (!authResult) {
      const deviceStart = await startDeviceFlow(baseUrl, fetchImpl);
      if (!deviceStart.configured || !deviceStart.deviceCode) {
        throw new Error(
          deviceStart.message ||
            `GitHub OAuth Device Flow is not configured on ${baseUrl}.\n` +
              `Authenticate quickly with GitHub CLI:\n` +
              `  1. Run: gh auth login\n` +
              `  2. Re-run: askpeer init --base-url ${baseUrl}\n` +
              `(Server admins can also enable Device Flow by setting GITHUB_CLIENT_ID.)`,
        );
      }

      stdout(
        `\nOpen ${deviceStart.verificationUri} and enter code: ${deviceStart.userCode}`,
      );
      const intervalMs = Math.max(deviceStart.interval ?? 5, 2) * 1000;
      const deadline = Date.now() + (deviceStart.expiresIn ?? 600) * 1000;

      while (Date.now() < deadline) {
        await sleep(intervalMs);
        const poll = await pollDeviceFlow(
          baseUrl,
          deviceStart.deviceCode,
          fetchImpl,
        );
        if (poll.status === "authorized" && poll.token && poll.user) {
          authResult = { token: poll.token, user: poll.user };
          break;
        }
        if (poll.status === "expired" || poll.status === "denied") {
          throw new Error(poll.message || `Device authorization ${poll.status}.`);
        }
      }

      if (!authResult) {
        throw new Error("Timed out waiting for GitHub Device Flow authorization.");
      }
    }

    if (!flags.dryRun) {
      writeConfig(
        {
          token: authResult.token,
          baseUrl,
          githubLogin: authResult.user.githubLogin,
          githubId: authResult.user.githubId,
          displayName: authResult.user.displayName ?? null,
          avatarUrl: authResult.user.avatarUrl ?? null,
          updatedAt: new Date().toISOString(),
        },
        { configDir: flags.configDir, homeDir: flags.homeDir },
      );
    }

    const actions = configureHarnesses({
      homeDir: paths.homeDir,
      baseUrl,
      token: authResult.token,
      harnesses: flags.harnesses,
      noHooks: flags.noHooks,
      dryRun: flags.dryRun,
    });

    if (flags.json) {
      stdout(
        JSON.stringify(
          {
            ok: true,
            dryRun: flags.dryRun,
            user: authResult.user.githubLogin,
            baseUrl,
            configPath: paths.configPath,
            actions,
          },
          null,
          2,
        ),
      );
      return 0;
    }

    stdout(
      `${flags.dryRun ? "[dry-run] " : ""}Authenticated as @${authResult.user.githubLogin} (${baseUrl})`,
    );
    if (!flags.dryRun) {
      stdout(`Saved credentials to ${paths.configPath} (0600)`);
    }
    for (const action of actions) {
      stdout(`  [${action.harness}] ${action.description}`);
    }
    stdout(`\nNext: run \`askpeer sync\` inside any GitHub repository.`);
    return 0;
  }

  if (cmd === "sync") {
    const cwd = path.resolve(flags.cwd || process.cwd());
    const repo = flags.repo || detectGitRepo(cwd);
    if (!repo) {
      if (flags.quiet) return 0;
      throw new Error(
        `Could not detect a GitHub remote in ${cwd}. Pass --repo owner/repo or run inside a git repository.`,
      );
    }

    const payload = buildRedactedSyncPayload({
      homeDir: paths.homeDir,
      cwd,
      repo,
    });

    if (flags.dryRun) {
      stdout(JSON.stringify(payload, null, 2));
      return 0;
    }

    if (!existingConfig?.token) {
      if (flags.quiet) return 0;
      throw new Error(
        `Not logged in to askpeer. Run \`askpeer init\` first.`,
      );
    }

    try {
      const resp = await postSyncPayload(
        baseUrl,
        existingConfig.token,
        payload,
        fetchImpl,
      );
      if (flags.json) {
        stdout(JSON.stringify(resp, null, 2));
      } else if (!flags.quiet) {
        stdout(
          `Synced ${resp.repo}@${resp.branch} (${resp.sessionsSynced} session${resp.sessionsSynced === 1 ? "" : "s"}, ${payload.touchedFiles.length} touched file${payload.touchedFiles.length === 1 ? "" : "s"}) -> ${baseUrl}`,
        );
      }
      return 0;
    } catch (err) {
      if (flags.quiet) return 0;
      throw err;
    }
  }

  if (cmd === "status") {
    const cwd = path.resolve(flags.cwd || process.cwd());
    const repo = flags.repo || detectGitRepo(cwd);
    const harnesses = detectHarnesses(paths.homeDir, flags.harnesses);
    const statusInfo = {
      authenticated: Boolean(existingConfig?.token),
      githubLogin: existingConfig?.githubLogin ?? null,
      baseUrl,
      configPath: paths.configPath,
      detectedRepo: repo,
      detectedHarnesses: harnesses,
    };

    if (flags.json) {
      stdout(JSON.stringify(statusInfo, null, 2));
      return 0;
    }

    stdout(`askpeer status`);
    stdout(
      `  Account:   ${existingConfig ? `@${existingConfig.githubLogin}` : "not logged in (run `askpeer init`)"}`,
    );
    stdout(`  Server:    ${baseUrl}`);
    stdout(`  Config:    ${paths.configPath}`);
    stdout(`  Repo:      ${repo ?? "(none detected in cwd)"}`);
    stdout(`  Harnesses: ${harnesses.join(", ")}`);
    return 0;
  }

  if (cmd === "peers") {
    if (!existingConfig?.token) {
      throw new Error(`Not logged in. Run \`askpeer init\` first.`);
    }
    const cwd = path.resolve(flags.cwd || process.cwd());
    const repo = flags.repo || detectGitRepo(cwd);
    if (!repo) {
      throw new Error(`Could not detect repo. Pass --repo owner/repo.`);
    }
    const result = await callMcpTool(
      baseUrl,
      existingConfig.token,
      "peers",
      { repo },
      fetchImpl,
    );
    stdout(
      flags.json && result.structuredContent
        ? JSON.stringify(result.structuredContent, null, 2)
        : result.text,
    );
    return result.isError ? 1 : 0;
  }

  if (cmd === "ask") {
    if (!existingConfig?.token) {
      throw new Error(`Not logged in. Run \`askpeer init\` first.`);
    }
    const to = flags.positional[1];
    const question = flags.positional.slice(2).join(" ").trim();
    if (!to || !question) {
      throw new Error(`Usage: askpeer ask <@username> <question> [--repo owner/repo]`);
    }
    const cwd = path.resolve(flags.cwd || process.cwd());
    const repo = flags.repo || detectGitRepo(cwd);
    if (!repo) {
      throw new Error(`Could not detect repo. Pass --repo owner/repo.`);
    }
    const result = await callMcpTool(
      baseUrl,
      existingConfig.token,
      "ask",
      { to, question, repo },
      fetchImpl,
    );
    stdout(
      flags.json && result.structuredContent
        ? JSON.stringify(result.structuredContent, null, 2)
        : result.text,
    );
    return result.isError ? 1 : 0;
  }

  if (cmd === "inbox") {
    if (!existingConfig?.token) {
      throw new Error(`Not logged in. Run \`askpeer init\` first.`);
    }
    const sub = flags.positional[1] || "list";
    if (sub === "list") {
      const result = await callMcpTool(
        baseUrl,
        existingConfig.token,
        "inbox",
        { action: "list" },
        fetchImpl,
      );
      stdout(
        flags.json && result.structuredContent
          ? JSON.stringify(result.structuredContent, null, 2)
          : result.text,
      );
      return result.isError ? 1 : 0;
    }
    if (sub === "reply") {
      const questionId = flags.positional[2];
      const answer = flags.positional.slice(3).join(" ").trim();
      if (!questionId || !answer) {
        throw new Error(`Usage: askpeer inbox reply <question_id> <answer>`);
      }
      const result = await callMcpTool(
        baseUrl,
        existingConfig.token,
        "inbox",
        { action: "reply", question_id: questionId, answer },
        fetchImpl,
      );
      stdout(
        flags.json && result.structuredContent
          ? JSON.stringify(result.structuredContent, null, 2)
          : result.text,
      );
      return result.isError ? 1 : 0;
    }
    throw new Error(`Unknown inbox subcommand "${sub}". Expected "list" or "reply".`);
  }

  throw new Error(`Unknown command "${cmd}". Run \`askpeer --help\` for usage.`);
}
