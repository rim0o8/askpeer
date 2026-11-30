import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { refreshSchemaQuery } from "../src/lib/refresh-schema.js";

import { familyIndexCheck, ledgerSeedSql } from "./seed-ledger.js";
import { probeRefresh } from "./probe-refresh.js";

export function deploy(run: (args: string[], json?: boolean) => string) {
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
  run(["deploy"]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  deploy((args, json) => execFileSync("pnpm", ["dlx", "wrangler@4.169.1", ...args], {
    cwd: new URL("../", import.meta.url),
    env: args[0] === "deploy" ? { ...process.env, ASKPEER_VERIFIED_DEPLOY: "1" } : process.env,
    encoding: "utf8",
    stdio: ["inherit", json ? "pipe" : "inherit", "inherit"],
  }) ?? "");
}
