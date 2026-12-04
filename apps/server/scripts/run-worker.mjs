import { spawn } from "node:child_process";
import { constants } from "node:os";
import { pathToFileURL } from "node:url";
import { createWorkerSnapshot } from "./build-assets.mjs";

export const WRANGLER = "wrangler@4.169.1";
export const SERVER_DIR = new URL("../", import.meta.url);
export const WRANGLER_CONFIG = "wrangler.jsonc";

export async function runWorker(command, args = [], env = process.env) {
  if (args.some(arg => /^(--assets|--config|-c|--cwd)(=|$)/.test(arg) || arg === "--")) {
    throw new Error("The Worker launcher supplies the Wrangler config and asset paths.");
  }
  const abort = new AbortController();
  let interruption;
  let child;
  let snapshot;
  const handlers = ["SIGTERM", "SIGINT", "SIGHUP"].map(signal => [signal, () => {
    interruption ??= signal;
    abort.abort();
    child?.kill(signal);
  }]);
  for (const [signal, handler] of handlers) process.on(signal, handler);
  try {
    snapshot = await createWorkerSnapshot({ dev: command === "dev", signal: abort.signal });
    abort.signal.throwIfAborted();
    const wranglerArgs = [command, snapshot.entrypoint, "--config", WRANGLER_CONFIG, "--assets", snapshot.assetsDir, ...args];
    child = spawn("pnpm", ["dlx", WRANGLER, ...wranglerArgs], {
      cwd: SERVER_DIR,
      env: { ...env, ASKPEER_WORKER_SNAPSHOT: "1" },
      stdio: "inherit",
    });
    const closed = new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("close", (code, signal) => resolve({ code, signal }));
    });
    try {
      if (child.pid) snapshot.trackWrangler(child.pid);
    } catch (error) {
      child.kill("SIGTERM");
      await closed;
      throw error;
    }
    const { code, signal } = await closed;
    return interruption ? 128 + constants.signals[interruption] : code ?? 128 + constants.signals[signal];
  } catch (error) {
    if (interruption && error === abort.signal.reason) return 128 + constants.signals[interruption];
    throw error;
  } finally {
    try {
      snapshot?.cleanup();
    } finally {
      for (const [signal, handler] of handlers) process.off(signal, handler);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await runWorker("dev", process.argv.slice(2));
}
