export interface AskpeerConfig {
  token: string;
  baseUrl: string;
  githubLogin: string;
  githubId?: number;
  displayName?: string | null;
  avatarUrl?: string | null;
  updatedAt: string;
}

export type HarnessName = "claude" | "codex" | "cursor" | "gemini";

export interface GitFileStatus {
  status: string;
  path: string;
}

export interface GitCommitSummary {
  sha: string;
  subject: string;
}

export interface SessionSummary {
  sessionId: string;
  harness: HarnessName;
  timestamp: string;
  branch?: string;
  title: string;
  activeGoal: string;
  decisions: string[];
  approachesRejected: string[];
  touchedFiles: string[];
  excerpts: Array<{
    role: "user" | "assistant";
    text: string;
    timestamp?: string;
  }>;
}

export interface SyncPayload {
  repo: string;
  branch: string;
  latestTitle: string;
  touchedFiles: string[];
  gitStatus: GitFileStatus[];
  recentCommits: GitCommitSummary[];
  sessions: SessionSummary[];
}

export interface PeerInfo {
  username: string;
  displayName?: string | null;
  avatarUrl?: string | null;
  branch: string;
  touchedFiles: string[];
  latestTitle: string;
  updatedAt: string;
}
