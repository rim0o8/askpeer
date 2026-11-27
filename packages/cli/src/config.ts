import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AskpeerConfig } from "./types.js";

export const DEFAULT_BASE_URL = "https://askpeer.dev";

export interface ResolvedPaths {
  homeDir: string;
  configDir: string;
  configPath: string;
}

export function normalizeBaseUrl(raw?: string | null): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return DEFAULT_BASE_URL;
  return trimmed.replace(/\/+$/, "");
}

export function resolvePaths(opts?: {
  configDir?: string;
  homeDir?: string;
}): ResolvedPaths {
  const homeDir = path.resolve(
    opts?.homeDir || process.env.ASKPEER_HOME_DIR || os.homedir(),
  );
  const configDir = path.resolve(
    opts?.configDir ||
      process.env.ASKPEER_CONFIG_DIR ||
      path.join(homeDir, ".askpeer"),
  );
  return {
    homeDir,
    configDir,
    configPath: path.join(configDir, "config.json"),
  };
}

export function readConfig(opts?: {
  configDir?: string;
  homeDir?: string;
}): AskpeerConfig | null {
  const { configPath } = resolvePaths(opts);
  if (!fs.existsSync(configPath)) return null;
  try {
    const raw = fs.readFileSync(configPath, "utf8");
    const parsed = JSON.parse(raw) as AskpeerConfig;
    if (!parsed.token || !parsed.baseUrl) return null;
    return {
      ...parsed,
      baseUrl: normalizeBaseUrl(parsed.baseUrl),
    };
  } catch {
    return null;
  }
}

export function writeConfig(
  config: AskpeerConfig,
  opts?: { configDir?: string; homeDir?: string },
): string {
  const { configDir, configPath } = resolvePaths(opts);
  fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
  const normalized: AskpeerConfig = {
    ...config,
    baseUrl: normalizeBaseUrl(config.baseUrl),
  };
  fs.writeFileSync(configPath, `${JSON.stringify(normalized, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  try {
    fs.chmodSync(configPath, 0o600);
  } catch {
    // Ignore on filesystems that don't support POSIX chmod
  }
  return configPath;
}

export function resolveBaseUrl(opts?: {
  baseUrl?: string;
  config?: AskpeerConfig | null;
}): string {
  return normalizeBaseUrl(
    opts?.baseUrl || process.env.ASKPEER_BASE_URL || opts?.config?.baseUrl || DEFAULT_BASE_URL,
  );
}
