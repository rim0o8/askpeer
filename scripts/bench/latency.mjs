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
  const rpc = (method, params = {}, caller = token) => json("/mcp", { jsonrpc: "2.0", id: 1, method, params },
    { Authorization: "Bearer " + caller });
  const tool = (name, args, caller) => rpc("tools/call", { name, arguments: args }, caller);
  const room = await tool("session", { action: "create", name: "Benchmark room" });
  const code = room.result.structuredContent.code;
  assert.match(code, /^\d{3}-\d{3}$/);
  const second = await json("/api/v1/auth/github", { githubToken: "second" });
  await tool("session", { action: "join", code }, second.token);
  await tool("share", { title: "Parser", summary: "The parser uses JSON lines.",
    decisions: ["Use JSON lines for the parser"], branch: "main" });
  async function ask() {
    const data = await tool("ask", { question: "What format does the parser use?" }, second.token);
    assert.equal(data.result.structuredContent.needs_human, false);
  }
  console.log("| Local API | Median ms (min–max) |\n|---|---:|");
  for (const [name, request] of [
    ["GET /healthz", () => json("/healthz")],
    ["GET discovery", () => json("/.well-known/oauth-authorization-server")],
    ["POST /oauth/register", register],
    ["MCP tools/list", () => rpc("tools/list")],
    ["MCP peers", () => tool("peers", {})],
    ["MCP grounded ask", ask],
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
  console.log("| Screen | Document TTFB ms | FCP ms | LCP through load + 500 ms |\n|---|---:|---:|---:|");
  for (const [name, path] of [["Landing", "/"], ["OAuth consent", authorize], ["Join active room", "/join/" + code]]) {
    const ttfb = [], fcp = [], lcp = [];
    for (let i = 0; i < 5; i++) {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: "block" });
      await context.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      const page = await context.newPage();
      await page.addInitScript(() => {
        new PerformanceObserver(list => {
          window.benchLcp = list.getEntries().at(-1).startTime;
        }).observe({ type: "largest-contentful-paint", buffered: true });
      });
      const response = await page.goto(origin + path);
      await page.waitForTimeout(500);
      assert.equal(response.status(), 200);
      await page.waitForFunction(() => performance.getEntriesByName("first-contentful-paint").length > 0);
      const metrics = await page.evaluate(() => [
        performance.getEntriesByType("navigation")[0].responseStart,
        performance.getEntriesByName("first-contentful-paint")[0].startTime,
        window.benchLcp,
      ]);
      ttfb.push(metrics[0]);
      fcp.push(metrics[1]);
      assert.ok(metrics[2] > 0);
      lcp.push(metrics[2]);
      await context.close();
    }
    console.log("| %s | %s | %s | %s |", name, summary(ttfb), summary(fcp), summary(lcp));
  }
} finally {
  try { await browser?.close(); } finally { server.kill(); }
}
