import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { refreshSchemaQuery } from "../src/lib/refresh-schema.js";

export function deploy(run: (args: string[], json?: boolean) => string) {
  run(["d1", "migrations", "apply", "DB", "--remote"]);
  const output = run(["d1", "execute", "DB", "--remote", "--json", "--command", refreshSchemaQuery], true);
  const [check] = JSON.parse(output);
  if (check?.success !== true || check.results?.[0]?.ready !== 1) {
    throw new Error("Migration 0003 is incomplete: check the family_id column and oauth_refresh_predecessor trigger.");
  }
  run(["deploy"]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  deploy((args, json) => execFileSync("pnpm", ["dlx", "wrangler@4.169.1", ...args], {
    cwd: new URL("../", import.meta.url),
    encoding: "utf8",
    stdio: ["inherit", json ? "pipe" : "inherit", "inherit"],
  }) ?? "");
}
