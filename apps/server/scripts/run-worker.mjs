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
  const { assetsDir, entrypoint, cleanup } = createWorkerSnapshot({ dev: command === "dev" });
  try {
    const wranglerArgs = [command, entrypoint, "--config", WRANGLER_CONFIG, "--assets", assetsDir, ...args];
    const child = spawn("pnpm", ["dlx", WRANGLER, ...wranglerArgs], {
      cwd: SERVER_DIR,
      env: { ...env, ASKPEER_WORKER_SNAPSHOT: "1" },
      stdio: "inherit",
    });
    const interrupt = () => child.kill("SIGINT");
    const terminate = () => child.kill("SIGTERM");
    process.on("SIGINT", interrupt);
    process.on("SIGTERM", terminate);
    try {
      return await new Promise((resolve, reject) => {
        child.once("error", reject);
        child.once("close", (code, signal) => resolve(code ?? 128 + constants.signals[signal]));
      });
    } finally {
      process.off("SIGINT", interrupt);
      process.off("SIGTERM", terminate);
    }
  } finally {
    cleanup();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await runWorker("dev", process.argv.slice(2));
}
