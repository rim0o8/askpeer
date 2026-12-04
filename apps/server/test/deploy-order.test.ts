import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { expectedTrigger } from "../src/lib/refresh-schema.js";
import { deploy } from "../scripts/deploy.js";
import { ledgerSeedSql } from "../scripts/seed-ledger.js";

it.each(["seed", "migration", "query", "missing trigger", "inert trigger", "malformed output", "ready"])("gates publication: %s", (stage) => {
  const commands: string[] = [];
  const run = (args: string[], json = false) => {
    const command = args[1] === "execute" ? (json ? "query" : "seed") : args[1] === "migrations" ? "migration" : "publish";
    commands.push(command);
    if (command === stage) throw Error("fixture");
    if (stage === "malformed output") return "";
    return JSON.stringify([{ success: true, results: [{ ready: Number(stage !== "missing trigger") }] },
      { success: true, results: [{ program: stage === "inert trigger" ? "SELECT 1" : expectedTrigger }] }]);
  };
  if (stage === "ready") {
    deploy(run);
    expect(commands).toEqual(["seed", "migration", "query", "publish"]);
  } else {
    expect(() => deploy(run)).toThrow();
    expect(commands).toEqual(stage === "seed" ? ["seed"] : stage === "migration" ? ["seed", "migration"] : ["seed", "migration", "query"]);
  }
});

it("connects the documented package command and Wrangler publish hook", () => {
  const read = (name: string) => readFileSync(new URL(name, import.meta.url), "utf8");
  const scripts = JSON.parse(read("../package.json")).scripts;
  expect(scripts["deploy:worker"]).toBe("tsx scripts/deploy.ts");
  expect(scripts["dev:worker"]).toBe("node scripts/run-worker.mjs");
  expect(read("../../../README.md")).toContain("pnpm --filter @askpeer/server run deploy:worker");
  const [, script] = JSON.parse(read("../wrangler.jsonc")).build.command.split(" ");
  const path = fileURLToPath(new URL("../" + script, import.meta.url));
  for (const command of ["deploy", "versions upload", "dev"]) {
    const env = { WRANGLER_COMMAND: command };
    const runHook = (extra: NodeJS.ProcessEnv) => spawnSync(process.execPath, [path], { env: { ...env, ...extra } }).status;
    expect(runHook({})).toBe(1);
    expect(runHook({ ASKPEER_WORKER_SNAPSHOT: "1" })).toBe(command === "dev" ? 0 : 1);
    expect(runHook({ ASKPEER_VERIFIED_DEPLOY: "1" })).toBe(1);
    expect(runHook({ ASKPEER_WORKER_SNAPSHOT: "1", ASKPEER_VERIFIED_DEPLOY: "1" })).toBe(0);
  }
});

it("adopts complete untracked schemas once and leaves partial ones pending", () => {
  const current = readFileSync(new URL("../db/schema.sql", import.meta.url), "utf8");
  for (const stage of ["current", "partial legacy", "partial family", "legacy", "migrated"]) {
    const db = new DatabaseSync(":memory:");
    try {
      db.exec(current);
      if (stage === "partial legacy") db.exec("DROP INDEX idx_inbox_broadcast");
      if (stage !== "current" && stage !== "partial legacy") db.exec("DROP TRIGGER oauth_refresh_predecessor");
      if (stage === "legacy" || stage === "migrated") db.exec("DROP INDEX idx_oauth_tokens_family_live; ALTER TABLE oauth_tokens DROP COLUMN family_id");
      if (stage === "migrated") db.exec(readFileSync(new URL("../db/migrations/0003_refresh_family.sql", import.meta.url), "utf8"));
      db.exec(ledgerSeedSql());
      db.exec(ledgerSeedSql());
      const names = db.prepare("SELECT name FROM d1_migrations ORDER BY name").all().map(row => row.name);
      const expected = stage === "partial legacy" ? [] : ["0002_v0_2_oauth_and_rooms.sql"];
      if (stage === "current" || stage === "migrated") expected.push("0003_refresh_family.sql");
      expect(names, stage).toEqual(expected);
    } finally { db.close(); }
  }
});

it("keeps a Worker without its D1 binding out of service", async () => {
  const { default: worker } = await import("../src/worker.js");
  expect((await worker.fetch(new Request("http://localhost/readyz"))).status).toBe(503);
  expect((await worker.fetch(new Request("http://localhost/healthz"))).status).toBe(200);
});

it.each(["absent", "wrong definition", "valid"])("verifies the family index with a complete ledger: %s", (index) => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(readFileSync(new URL("../db/schema.sql", import.meta.url), "utf8"));
    db.exec(ledgerSeedSql());
    expect(db.prepare("SELECT count(*) AS n FROM d1_migrations").get()?.n).toBe(2);
    if (index !== "valid") db.exec("DROP INDEX idx_oauth_tokens_family_live");
    if (index === "wrong definition") db.exec("CREATE INDEX idx_oauth_tokens_family_live ON oauth_tokens(client_id)");

    let published = false;
    const run = (args: string[], json = false) => {
      if (args[0] === "deploy") published = true;
      if (args[1] !== "execute") return "";
      const sql = args[args.indexOf("--command") + 1]!;
      if (!json) { db.exec(sql); return ""; }
      const result = db.prepare(sql).get();
      return JSON.stringify([{ success: true, results: [result] }, { success: true, results: [{ program: expectedTrigger }] }]);
    };
    if (index === "valid") deploy(run);
    else expect(() => deploy(run)).toThrow(/idx_oauth_tokens_family_live/);
    expect(published).toBe(index === "valid");
  } finally { db.close(); }
});
