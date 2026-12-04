import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { refreshSchemaQuery } from "../src/lib/refresh-schema.js";

import { familyIndexCheck, ledgerSeedSql } from "./seed-ledger.js";
import { probeRefresh } from "./probe-refresh.js";
// @ts-expect-error -- shared plain ESM launcher
import { runWorker, SERVER_DIR, WRANGLER, WRANGLER_CONFIG } from "./run-worker.mjs";

export function deploy(
  run: (args: string[], json?: boolean) => string,
  publish: () => string | Promise<number> = () => run(["deploy"]),
) {
  run(["d1", "execute", "DB", "--remote", "--yes", "--command", ledgerSeedSql()]);
  run(["d1", "migrations", "apply", "DB", "--remote"]);
  const output = run(["d1", "execute", "DB", "--remote", "--json", "--command",
    `SELECT ready AND ${familyIndexCheck} AS ready FROM (${refreshSchemaQuery})` +
    "; SELECT sql AS program FROM sqlite_master WHERE name='oauth_refresh_predecessor' AND type='trigger'"], true);
  const [check, trigger] = JSON.parse(output);
  if (check?.success !== true || check.results?.[0]?.ready !== 1) {
    throw new Error("Migration 0003 is incomplete: check the family_id column, oauth_refresh_predecessor trigger and idx_oauth_tokens_family_live index.");
  }
  probeRefresh(trigger?.results?.[0]?.program);
  return publish();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const dryRun = args[0] === "--dry-run";
  const outdir = args.length === 3 && args[1] === "--outdir" ? args[2] : undefined;
  if (args.length && !(dryRun && (args.length === 1 || outdir))) {
    throw new Error("Usage: pnpm run deploy:worker [--dry-run [--outdir DIR]]");
  }
  const deployArgs = dryRun ? ["--dry-run"] : [];
  if (outdir) deployArgs.push(`--outdir=${outdir}`);
  const publish = () => runWorker("deploy", deployArgs, { ...process.env, ASKPEER_VERIFIED_DEPLOY: "1" });
  const run = (args: string[], json?: boolean) => execFileSync("pnpm", ["dlx", WRANGLER, ...args, "--config", WRANGLER_CONFIG], {
    cwd: SERVER_DIR,
    encoding: "utf8",
    stdio: ["inherit", json ? "pipe" : "inherit", "inherit"],
  }) ?? "";
  // Wrangler's dry-run bundles the Worker and hashes assets locally. Skip D1 entirely.
  process.exitCode = await (dryRun ? publish() : deploy(run, publish));
}
