import fs from "node:fs";
import path from "node:path";
import { parseGitRemoteToRepo } from "./git.js";
import type { HarnessName, SessionSummary } from "./types.js";

const DECISION_HINT =
  /\b(?:decided|decision|chose|choosing|using|switched to|opted for|architecture|went with|implemented|because|instead of|strategy|design)\b/i;

const REJECTED_HINT =
  /\b(?:rejected|avoided|dropped|abandoned|tried .*? but|didn't work|did not work|instead of|ruled out|reverted|won't use|cannot use)\b/i;

function truncate(str: string, maxLen: number): string {
  const clean = str.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

function isSystemNoise(text: string): boolean {
  const t = text.trim();
  if (!t) return true;
  if (t.startsWith("<environment_context>") || t.startsWith("<permissions instructions>")) {
    return true;
  }
  if (t.startsWith("<system-reminder>") || t.startsWith("# AGENTS.md instructions")) {
    return true;
  }
  if (t.startsWith("<user_action>") || t.startsWith("<turn_aborted>")) {
    return true;
  }
  return false;
}

function extractSentencesMatching(texts: string[], pattern: RegExp, limit: number): string[] {
  const results: string[] = [];
  const seen = new Set<string>();
  for (const block of texts) {
    const lines = block.split(/\r?\n|(?<=[.!?])\s+/);
    for (const rawLine of lines) {
      const line = rawLine.replace(/^[-*>\s#]+/, "").trim();
      if (line.length < 20 || line.length > 320) continue;
      if (pattern.test(line)) {
        const key = line.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          results.push(truncate(line, 240));
          if (results.length >= limit) return results;
        }
      }
    }
  }
  return results;
}

interface RawTurn {
  role: "user" | "assistant";
  text: string;
  timestamp?: string;
}

function summarizeRawSession(params: {
  sessionId: string;
  harness: HarnessName;
  timestamp: string;
  branch?: string;
  explicitTitle?: string;
  turns: RawTurn[];
  touchedFiles: Set<string>;
  cwdPrefix?: string;
}): SessionSummary | null {
  const meaningfulUserTurns = params.turns.filter(
    (t) => t.role === "user" && !isSystemNoise(t.text),
  );
  const meaningfulAssistantTurns = params.turns.filter(
    (t) => t.role === "assistant" && !isSystemNoise(t.text),
  );

  if (meaningfulUserTurns.length === 0 && meaningfulAssistantTurns.length === 0) {
    return null;
  }

  const firstUser = meaningfulUserTurns[0]?.text ?? "";
  const latestUser =
    meaningfulUserTurns[meaningfulUserTurns.length - 1]?.text ?? firstUser;

  const title = truncate(
    params.explicitTitle || firstUser.split(/\r?\n/)[0] || "Coding session",
    120,
  );
  const activeGoal = truncate(latestUser || title, 280);

  const assistantTexts = meaningfulAssistantTurns.map((t) => t.text);
  const allTexts = [...assistantTexts, ...meaningfulUserTurns.map((t) => t.text)];

  const decisions = extractSentencesMatching(allTexts, DECISION_HINT, 5);
  const approachesRejected = extractSentencesMatching(allTexts, REJECTED_HINT, 4);

  // Normalize touched files relative to cwd if possible
  const normalizedFiles: string[] = [];
  for (const f of params.touchedFiles) {
    let rel = f;
    if (params.cwdPrefix && f.startsWith(params.cwdPrefix)) {
      rel = f.slice(params.cwdPrefix.length).replace(/^\/+/, "");
    }
    if (rel && !normalizedFiles.includes(rel)) {
      normalizedFiles.push(rel);
    }
    if (normalizedFiles.length >= 25) break;
  }

  // Build compact excerpts: first user prompt + last 2 user/assistant exchanges
  const selectedTurns: RawTurn[] = [];
  if (meaningfulUserTurns[0]) {
    selectedTurns.push(meaningfulUserTurns[0]);
  }
  const tail = params.turns
    .filter((t) => !isSystemNoise(t.text))
    .slice(-5);
  for (const t of tail) {
    if (!selectedTurns.includes(t)) {
      selectedTurns.push(t);
    }
  }

  const excerpts = selectedTurns.slice(0, 6).map((t) => ({
    role: t.role,
    text: truncate(t.text, 500),
    timestamp: t.timestamp,
  }));

  return {
    sessionId: params.sessionId,
    harness: params.harness,
    timestamp: params.timestamp,
    branch: params.branch,
    title,
    activeGoal,
    decisions,
    approachesRejected,
    touchedFiles: normalizedFiles,
    excerpts,
  };
}

export function encodeClaudeProjectPath(cwd: string): string {
  return path.resolve(cwd).replace(/[^A-Za-z0-9]/g, "-");
}

export function parseClaudeJsonlContent(
  content: string,
  fallbackSessionId: string,
  cwd?: string,
): SessionSummary | null {
  const turns: RawTurn[] = [];
  const touchedFiles = new Set<string>();
  let explicitTitle: string | undefined;
  let latestTimestamp = "";
  let branch: string | undefined;
  let sessionId = fallbackSessionId;

  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let rec: Record<string, unknown>;
    try {
      rec = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      continue;
    }

    if (typeof rec.sessionId === "string" && rec.sessionId) {
      sessionId = rec.sessionId;
    }
    if (typeof rec.timestamp === "string" && rec.timestamp > latestTimestamp) {
      latestTimestamp = rec.timestamp;
    }
    if (typeof rec.gitBranch === "string" && rec.gitBranch) {
      branch = rec.gitBranch;
    }
    if (rec.type === "ai-title" && typeof rec.aiTitle === "string") {
      explicitTitle = rec.aiTitle;
    }
    if (rec.type === "summary" && typeof rec.summary === "string") {
      explicitTitle = rec.summary;
    }

    if (rec.type === "user" || rec.type === "assistant") {
      const msg = rec.message as Record<string, unknown> | undefined;
      const role = rec.type === "user" ? "user" : "assistant";
      const ts = typeof rec.timestamp === "string" ? rec.timestamp : undefined;
      if (!msg) continue;

      if (typeof msg.content === "string") {
        turns.push({ role, text: msg.content, timestamp: ts });
      } else if (Array.isArray(msg.content)) {
        const textParts: string[] = [];
        for (const part of msg.content as Array<Record<string, unknown>>) {
          if (part.type === "text" && typeof part.text === "string") {
            textParts.push(part.text);
          } else if (part.type === "tool_use" && part.input && typeof part.input === "object") {
            const inp = part.input as Record<string, unknown>;
            const fileCandidate =
              inp.file_path ?? inp.path ?? inp.target_file ?? inp.notebook_path;
            if (typeof fileCandidate === "string" && fileCandidate.trim()) {
              touchedFiles.add(fileCandidate.trim());
            }
          }
        }
        if (textParts.length > 0) {
          turns.push({ role, text: textParts.join("\n"), timestamp: ts });
        }
      }
    }
  }

  return summarizeRawSession({
    sessionId,
    harness: "claude",
    timestamp: latestTimestamp || new Date(0).toISOString(),
    branch,
    explicitTitle,
    turns,
    touchedFiles,
    cwdPrefix: cwd,
  });
}

function collectClaudeSessions(
  homeDir: string,
  cwd: string,
  maxSessions: number,
): SessionSummary[] {
  const projectsDir = path.join(homeDir, ".claude", "projects");
  if (!fs.existsSync(projectsDir)) return [];

  const encoded = encodeClaudeProjectPath(cwd);
  const candidateDirs: string[] = [];

  for (const entry of fs.readdirSync(projectsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    // Match exact encoded cwd OR worktrees belonging to the same project prefix
    if (
      entry.name === encoded ||
      entry.name.startsWith(`${encoded}--`)
    ) {
      candidateDirs.push(path.join(projectsDir, entry.name));
    }
  }

  const jsonlFiles: Array<{ filePath: string; mtimeMs: number }> = [];
  for (const dir of candidateDirs) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith(".jsonl")) {
        const full = path.join(dir, entry.name);
        try {
          const st = fs.statSync(full);
          jsonlFiles.push({ filePath: full, mtimeMs: st.mtimeMs });
        } catch {
          // ignore
        }
      }
    }
  }

  jsonlFiles.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const summaries: SessionSummary[] = [];

  for (const item of jsonlFiles.slice(0, maxSessions * 2)) {
    try {
      const content = fs.readFileSync(item.filePath, "utf8");
      const fallbackId = path.basename(item.filePath, ".jsonl");
      const parsed = parseClaudeJsonlContent(content, fallbackId, cwd);
      if (parsed) {
        if (parsed.timestamp === new Date(0).toISOString()) {
          parsed.timestamp = new Date(item.mtimeMs).toISOString();
        }
        summaries.push(parsed);
        if (summaries.length >= maxSessions) break;
      }
    } catch {
      // ignore unreadable file
    }
  }

  return summaries;
}

export function parseCodexJsonlContent(
  content: string,
  fallbackSessionId: string,
  filter?: { cwd?: string; repo?: string },
): SessionSummary | null {
  const lines = content.split(/\r?\n/);
  let sessionId = fallbackSessionId;
  let sessionCwd: string | undefined;
  let sessionRepo: string | null = null;
  let branch: string | undefined;
  let latestTimestamp = "";
  const turns: RawTurn[] = [];
  const touchedFiles = new Set<string>();

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let rec: Record<string, unknown>;
    try {
      rec = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      continue;
    }

    if (typeof rec.timestamp === "string" && rec.timestamp > latestTimestamp) {
      latestTimestamp = rec.timestamp;
    }

    if (rec.type === "session_meta" && rec.payload && typeof rec.payload === "object") {
      const p = rec.payload as Record<string, unknown>;
      if (typeof p.id === "string") sessionId = p.id;
      else if (typeof p.session_id === "string") sessionId = p.session_id;
      if (typeof p.cwd === "string") sessionCwd = p.cwd;
      if (p.git && typeof p.git === "object") {
        const g = p.git as Record<string, unknown>;
        if (typeof g.branch === "string") branch = g.branch;
        if (typeof g.repository_url === "string") {
          sessionRepo = parseGitRemoteToRepo(g.repository_url);
        }
      }

      if (filter?.cwd || filter?.repo) {
        const resolvedFilterCwd = filter.cwd ? path.resolve(filter.cwd) : null;
        const cwdMatches =
          resolvedFilterCwd &&
          sessionCwd &&
          (path.resolve(sessionCwd) === resolvedFilterCwd ||
            path.resolve(sessionCwd).startsWith(`${resolvedFilterCwd}${path.sep}`));
        const repoMatches =
          filter.repo &&
          sessionRepo &&
          sessionRepo.toLowerCase() === filter.repo.toLowerCase();
        if (!cwdMatches && !repoMatches) {
          return null;
        }
      }
    }

    if (rec.type === "response_item" && rec.payload && typeof rec.payload === "object") {
      const p = rec.payload as Record<string, unknown>;
      const ts = typeof rec.timestamp === "string" ? rec.timestamp : undefined;

      if (p.type === "message" && (p.role === "user" || p.role === "assistant")) {
        const role = p.role;
        const textParts: string[] = [];
        if (typeof p.content === "string") {
          textParts.push(p.content);
        } else if (Array.isArray(p.content)) {
          for (const item of p.content as Array<Record<string, unknown>>) {
            if (
              (item.type === "input_text" ||
                item.type === "output_text" ||
                item.type === "text") &&
              typeof item.text === "string"
            ) {
              textParts.push(item.text);
            }
          }
        }
        const joined = textParts.join("\n").trim();
        if (joined && !isSystemNoise(joined)) {
          turns.push({ role, text: joined, timestamp: ts });
        }
      } else if (
        (p.type === "function_call" || p.type === "custom_tool_call") &&
        typeof p.arguments === "string"
      ) {
        // Extract touched file paths from apply_patch or file write arguments
        const patchMatches = p.arguments.matchAll(/\*\*\* (?:Update|Add|Delete) File:\s*([^\r\n]+)/g);
        for (const m of patchMatches) {
          if (m[1]) touchedFiles.add(m[1].trim());
        }
      } else if (p.type === "custom_tool_call" && typeof p.input === "string") {
        const patchMatches = p.input.matchAll(/\*\*\* (?:Update|Add|Delete) File:\s*([^\r\n]+)/g);
        for (const m of patchMatches) {
          if (m[1]) touchedFiles.add(m[1].trim());
        }
      }
    }
  }

  // If no session_meta matched filter when filter was provided, reject
  if ((filter?.cwd || filter?.repo) && !sessionCwd && !sessionRepo) {
    return null;
  }

  return summarizeRawSession({
    sessionId,
    harness: "codex",
    timestamp: latestTimestamp || new Date(0).toISOString(),
    branch,
    turns,
    touchedFiles,
    cwdPrefix: sessionCwd || filter?.cwd,
  });
}

function walkJsonlFilesRecentFirst(
  rootDir: string,
  maxScan: number,
): Array<{ filePath: string; mtimeMs: number }> {
  if (!fs.existsSync(rootDir)) return [];
  const found: Array<{ filePath: string; mtimeMs: number }> = [];

  function walk(dir: string): void {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    // Sort descending so recent year/month/day folders come first
    entries.sort((a, b) => b.name.localeCompare(a.name));
    for (const entry of entries) {
      if (found.length >= maxScan) return;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
        try {
          const st = fs.statSync(full);
          found.push({ filePath: full, mtimeMs: st.mtimeMs });
        } catch {
          // ignore
        }
      }
    }
  }

  walk(rootDir);
  found.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return found;
}

function collectCodexSessions(
  homeDir: string,
  cwd: string,
  repo: string,
  maxSessions: number,
): SessionSummary[] {
  const sessionsDir = path.join(homeDir, ".codex", "sessions");
  const candidates = walkJsonlFilesRecentFirst(sessionsDir, 80);
  const summaries: SessionSummary[] = [];

  for (const item of candidates) {
    try {
      // Quick first-line check before reading massive JSONL files
      const fd = fs.openSync(item.filePath, "r");
      const buf = Buffer.alloc(4096);
      const bytesRead = fs.readSync(fd, buf, 0, buf.length, 0);
      fs.closeSync(fd);
      const head = buf.subarray(0, bytesRead).toString("utf8");
      const firstLine = head.split(/\r?\n/)[0] ?? "";
      if (firstLine) {
        try {
          const meta = JSON.parse(firstLine) as Record<string, unknown>;
          if (meta.type === "session_meta" && meta.payload && typeof meta.payload === "object") {
            const p = meta.payload as Record<string, unknown>;
            const metaCwd = typeof p.cwd === "string" ? path.resolve(p.cwd) : "";
            const g = (p.git as Record<string, unknown> | undefined) ?? {};
            const metaRepo =
              typeof g.repository_url === "string"
                ? parseGitRemoteToRepo(g.repository_url)
                : null;
            const resolvedCwd = path.resolve(cwd);
            const cwdMatch =
              metaCwd === resolvedCwd || metaCwd.startsWith(`${resolvedCwd}${path.sep}`);
            const repoMatch =
              metaRepo && metaRepo.toLowerCase() === repo.toLowerCase();
            if (!cwdMatch && !repoMatch) continue;
          }
        } catch {
          // fall through to full parse
        }
      }

      const content = fs.readFileSync(item.filePath, "utf8");
      const fallbackId = path.basename(item.filePath, ".jsonl");
      const parsed = parseCodexJsonlContent(content, fallbackId, { cwd, repo });
      if (parsed) {
        if (parsed.timestamp === new Date(0).toISOString()) {
          parsed.timestamp = new Date(item.mtimeMs).toISOString();
        }
        summaries.push(parsed);
        if (summaries.length >= maxSessions) break;
      }
    } catch {
      // ignore
    }
  }

  return summaries;
}

export function parseCursorTranscriptContent(
  content: string,
  fallbackSessionId: string,
  timestampIso: string,
): SessionSummary | null {
  const trimmed = content.trim();
  if (!trimmed) return null;

  const turns: RawTurn[] = [];
  const touchedFiles = new Set<string>();

  // Cursor transcripts can be JSONL, JSON array/object, or plain Markdown/text transcript
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const items = Array.isArray(parsed)
        ? parsed
        : Array.isArray((parsed as Record<string, unknown>).messages)
          ? ((parsed as Record<string, unknown>).messages as unknown[])
          : null;
      if (items) {
        for (const rawItem of items) {
          if (!rawItem || typeof rawItem !== "object") continue;
          const m = rawItem as Record<string, unknown>;
          const role = m.role === "user" ? "user" : m.role === "assistant" ? "assistant" : null;
          const text = typeof m.content === "string" ? m.content : typeof m.text === "string" ? m.text : "";
          if (role && text) turns.push({ role, text });
        }
      }
    } catch {
      // Maybe JSONL
      for (const line of trimmed.split(/\r?\n/)) {
        try {
          const m = JSON.parse(line) as Record<string, unknown>;
          const role = m.role === "user" ? "user" : m.role === "assistant" ? "assistant" : null;
          const text = typeof m.content === "string" ? m.content : typeof m.text === "string" ? m.text : "";
          if (role && text) turns.push({ role, text });
        } catch {
          // ignore
        }
      }
    }
  }

  if (turns.length === 0) {
    // Parse plain text / Markdown blocks ("user:" / "assistant:")
    const blocks = trimmed.split(/\n(?=(?:user|human|assistant|agent)\s*:)/i);
    for (const block of blocks) {
      const m = block.match(/^(user|human|assistant|agent)\s*:\s*([\s\S]+)$/i);
      if (m?.[1] && m[2]) {
        const role = /user|human/i.test(m[1]) ? "user" : "assistant";
        turns.push({ role, text: m[2].trim() });
      }
    }
    if (turns.length === 0) {
      turns.push({ role: "assistant", text: trimmed });
    }
  }

  return summarizeRawSession({
    sessionId: fallbackSessionId,
    harness: "cursor",
    timestamp: timestampIso,
    turns,
    touchedFiles,
  });
}

function collectCursorSessions(
  homeDir: string,
  cwd: string,
  maxSessions: number,
): SessionSummary[] {
  const cursorProjects = path.join(homeDir, ".cursor", "projects");
  if (!fs.existsSync(cursorProjects)) return [];

  const encoded = encodeClaudeProjectPath(cwd).replace(/^-+/, "");
  const baseName = path.basename(cwd);
  const summaries: SessionSummary[] = [];

  for (const entry of fs.readdirSync(cursorProjects, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const projectPath = path.join(cursorProjects, entry.name);
    const nameMatches =
      entry.name.includes(encoded) ||
      entry.name.endsWith(`-${baseName}`) ||
      entry.name === baseName;

    const transcriptsDir = path.join(projectPath, "agent-transcripts");
    if (!fs.existsSync(transcriptsDir)) continue;

    // If directory name is numeric workspace ID, check if any transcript mentions cwd or repo basename
    const files = fs
      .readdirSync(transcriptsDir, { withFileTypes: true })
      .filter((f) => f.isFile() && /\.(?:txt|md|json|jsonl)$/i.test(f.name))
      .map((f) => {
        const full = path.join(transcriptsDir, f.name);
        const st = fs.statSync(full);
        return { full, name: f.name, mtimeMs: st.mtimeMs };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs);

    for (const f of files) {
      try {
        const content = fs.readFileSync(f.full, "utf8");
        if (!nameMatches && !content.includes(cwd)) continue;
        const parsed = parseCursorTranscriptContent(
          content,
          path.basename(f.name, path.extname(f.name)),
          new Date(f.mtimeMs).toISOString(),
        );
        if (parsed) {
          summaries.push(parsed);
          if (summaries.length >= maxSessions) return summaries;
        }
      } catch {
        // ignore
      }
    }
  }

  return summaries;
}

export function collectRepoSessions(opts: {
  homeDir: string;
  cwd: string;
  repo: string;
  maxPerHarness?: number;
}): SessionSummary[] {
  const limit = opts.maxPerHarness ?? 5;
  const claude = collectClaudeSessions(opts.homeDir, opts.cwd, limit);
  const codex = collectCodexSessions(opts.homeDir, opts.cwd, opts.repo, limit);
  const cursor = collectCursorSessions(opts.homeDir, opts.cwd, limit);

  const combined = [...claude, ...codex, ...cursor];
  combined.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  return combined.slice(0, 10);
}
