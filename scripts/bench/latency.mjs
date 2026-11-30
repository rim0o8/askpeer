import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chromium } from "playwright-core";

function summary(samples) {
  assert.equal(samples.length, 5);
  const sorted = samples.toSorted((a, b) => a - b).map(n => n.toFixed(2));
  return sorted[2] + " (" + sorted[0] + "–" + sorted[4] + ")";
}

const server = spawn(process.execPath, [
  "--import", "./scripts/bench/offline-github.mjs", "apps/server/dist/node.js",
], {
  env: { HOST: "127.0.0.1", PORT: "0", NODE_ENV: "production", ASKPEER_ENCRYPTION_KEY: "benchmark-only" },
  stdio: ["ignore", "pipe", "inherit"],
});
let browser;
try {
  const finished = once(server, "exit").then(([code]) => { throw Error("Server exited: " + code); });
  const [banner] = await Promise.race([once(server.stdout, "data"), finished]);
  const origin = String(banner).match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  assert.ok(origin);
  async function json(path, body, headers = {}) {
    const response = await fetch(origin + path, body === undefined ? {} : {
      method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body),
    });
    assert.ok(response.ok, path + " " + response.status);
    const data = await response.json();
    assert.ok(!data.error && !data.result?.isError, path);
    return data;
  }
  const redirect = origin + "/callback";
  const register = () => json("/oauth/register", { redirect_uris: [redirect], client_name: "Benchmark" });
  const client = await register();
  const authorize = "/oauth/authorize?" + new URLSearchParams({
    client_id: client.client_id, redirect_uri: redirect, response_type: "code",
    code_challenge: "a".repeat(43), code_challenge_method: "S256",
  });
  const { token } = await json("/api/v1/auth/github", { githubToken: "synthetic" });
  const rpc = (method, params = {}) => json("/mcp", { jsonrpc: "2.0", id: 1, method, params },
    { Authorization: "Bearer " + token });
  const tool = (name, args) => rpc("tools/call", { name, arguments: args });
  const room = await tool("session", { action: "create", name: "Benchmark room" });
  const code = room.result.structuredContent.code;
  assert.match(code, /^\d{3}-\d{3}$/);
  console.log("| Local API | Median ms (min–max) |\n|---|---:|");
  for (const [name, request] of [
    ["GET /healthz", () => json("/healthz")],
    ["GET discovery", () => json("/.well-known/oauth-authorization-server")],
    ["POST /oauth/register", register],
    ["MCP tools/list", () => rpc("tools/list")],
    ["MCP peers", () => tool("peers", {})],
  ]) {
    await request();
    const samples = [];
    for (let i = 0; i < 5; i++) {
      const start = performance.now();
      await request();
      samples.push(performance.now() - start);
    }
    console.log("| %s | %s |", name, summary(samples));
  }
  browser = await chromium.launch();
  console.log("\nChromium %s, 1280 × 800\n", browser.version());
  console.log("| Screen | Document TTFB ms | FCP ms |\n|---|---:|---:|");
  for (const [name, path] of [["Landing", "/"], ["OAuth consent", authorize], ["Join active room", "/join/" + code]]) {
    const ttfb = [], fcp = [];
    for (let i = 0; i < 5; i++) {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: "block" });
      await context.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      const page = await context.newPage();
      const response = await page.goto(origin + path);
      assert.equal(response.status(), 200);
      await page.waitForFunction(() => performance.getEntriesByName("first-contentful-paint").length > 0);
      const metrics = await page.evaluate(() => [
        performance.getEntriesByType("navigation")[0].responseStart,
        performance.getEntriesByName("first-contentful-paint")[0].startTime,
      ]);
      ttfb.push(metrics[0]);
      fcp.push(metrics[1]);
      await context.close();
    }
    console.log("| %s | %s | %s |", name, summary(ttfb), summary(fcp));
  }
} finally {
  try { await browser?.close(); } finally { server.kill(); }
}
