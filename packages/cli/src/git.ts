import { execFileSync } from "node:child_process";
import type { GitCommitSummary, GitFileStatus } from "./types.js";

export function parseGitRemoteToRepo(remoteUrl: string): string | null {
  const trimmed = remoteUrl.trim();
  if (!trimmed) return null;

  // Match SSH: git@github.com:owner/repo.git or ssh://git@github.com/owner/repo.git
  const sshColon = trimmed.match(/^(?:[\w.-]+@)[\w.-]+:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?\/?$/);
  if (sshColon?.[1]) {
    return sshColon[1];
  }

  // Match HTTPS / SSH URL: https://github.com/owner/repo.git, https://token@github.com/owner/repo
  try {
    const url = new URL(trimmed);
    const parts = url.pathname
      .replace(/^\/+/, "")
      .replace(/\/+$/, "")
      .replace(/\.git$/i, "")
      .split("/")
      .filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[parts.length - 2]}/${parts[parts.length - 1]}`;
    }
  } catch {
    // Fallback regex for git:// or custom host strings
    const fallback = trimmed.match(/[:/]([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?\/?$/);
    if (fallback?.[1]) return fallback[1];
  }

  return null;
}

function runGit(cwd: string, args: string[]): string | null {
  try {
    return execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trimEnd();
  } catch {
    return null;
  }
}

export function detectGitRepo(cwd: string): string | null {
  const origin = runGit(cwd, ["remote", "get-url", "origin"]);
  if (origin) {
    const parsed = parseGitRemoteToRepo(origin);
    if (parsed) return parsed;
  }
  const remotesRaw = runGit(cwd, ["remote"]);
  if (remotesRaw) {
    for (const remote of remotesRaw.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)) {
      const url = runGit(cwd, ["remote", "get-url", remote]);
      if (url) {
        const parsed = parseGitRemoteToRepo(url);
        if (parsed) return parsed;
      }
    }
  }
  return null;
}

export function getGitState(cwd: string): {
  rootDir: string | null;
  branch: string;
  status: GitFileStatus[];
  recentCommits: GitCommitSummary[];
  touchedFiles: string[];
} {
  const rootDir = runGit(cwd, ["rev-parse", "--show-toplevel"])?.trim() || null;
  const branch =
    runGit(cwd, ["rev-parse", "--abbrev-ref", "HEAD"])?.trim() || "HEAD";

  // Collect paths/status ONLY — never read untracked or .env file contents!
  const statusRaw = runGit(cwd, ["status", "--short"]) ?? "";
  const status: GitFileStatus[] = [];
  const touchedSet = new Set<string>();

  for (const line of statusRaw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const code = line.slice(0, 2).trim() || "?";
    let filePath = line.slice(3).trim();
    if (filePath.includes(" -> ")) {
      filePath = filePath.split(" -> ").pop()!.trim();
    }
    filePath = filePath.replace(/^"|"$/g, "");
    if (filePath) {
      status.push({ status: code, path: filePath });
      touchedSet.add(filePath);
    }
  }

  const logRaw = runGit(cwd, ["log", "-n", "10", "--oneline"]) ?? "";
  const recentCommits: GitCommitSummary[] = [];
  for (const line of logRaw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const spaceIdx = trimmed.indexOf(" ");
    if (spaceIdx > 0) {
      recentCommits.push({
        sha: trimmed.slice(0, spaceIdx),
        subject: trimmed.slice(spaceIdx + 1).trim(),
      });
    } else {
      recentCommits.push({ sha: trimmed, subject: "" });
    }
  }

  // Also check files touched in recent commit if working tree is clean
  if (touchedSet.size === 0) {
    const recentFilesRaw =
      runGit(cwd, ["diff-tree", "--no-commit-id", "--name-only", "-r", "HEAD"]) ?? "";
    for (const f of recentFilesRaw.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)) {
      touchedSet.add(f);
    }
  }

  return {
    rootDir,
    branch,
    status,
    recentCommits,
    touchedFiles: [...touchedSet].slice(0, 50),
  };
}
