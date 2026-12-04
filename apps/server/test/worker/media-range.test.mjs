// End-to-end byte ranges against the Worker as wrangler dev builds and runs it, with the
// same Static Assets routing as production (`assets.run_worker_first`) and the same build
// step: build/assets and its manifest are generated from a fixture copy of public/.
// pnpm install --frozen-lockfile && pnpm exec playwright-core install chromium
// pnpm test:worker   (WRANGLER="path/to/wrangler" reuses a local wrangler instead of pnpm dlx)
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { ASSETS_DIR, buildAssets } from "../../scripts/build-assets.mjs";

const serverDir = fileURLToPath(new URL("../../", import.meta.url));
const poster = readFileSync(path.join(serverDir, "public/media/askpeer-lp-demo-poster.webp"));
const video = readFileSync(path.join(serverDir, "public/media/askpeer-lp-demo.mp4"));
const POSTER = "/media/askpeer-lp-demo-poster.webp";
const VIDEO = "/media/askpeer-lp-demo.mp4";
const NESTED = "/media/nested/deeper/clip.bin";
const clip = Buffer.from(Array.from({ length: 9000 }, (_, i) => i % 251));
const HUGE = "9".repeat(351);

async function freePort() {
  const server = createServer().listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

let wrangler;
let origin;
let scratch;

before(async () => {
  const [port, inspectorPort] = [await freePort(), await freePort()];
  // Snapshot a copy of public/ plus a nested file into build/assets, as the build step does.
  scratch = mkdtempSync(path.join(tmpdir(), "askpeer-wrangler-"));
  cpSync(path.join(serverDir, "public"), path.join(scratch, "public"), { recursive: true });
  mkdirSync(path.join(scratch, "public/media/nested/deeper"), { recursive: true });
  writeFileSync(path.join(scratch, "public", NESTED), clip);
  buildAssets({ dev: true, source: path.join(scratch, "public") });
  const args = ["dev", "--ip", "127.0.0.1", "--port", String(port), "--inspector-port", String(inspectorPort),
    "--persist-to", path.join(scratch, "state")];
  const [command, prefix] = process.env.WRANGLER ? [process.env.WRANGLER, []] : ["pnpm", ["dlx", "wrangler@4.169.1"]];
  wrangler = spawn(command, [...prefix, ...args], { cwd: serverDir, stdio: ["ignore", "pipe", "pipe"], detached: true });
  let log = "";
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("wrangler dev did not start:\n" + log)), 180_000);
    const onData = chunk => {
      log += chunk;
      if (/Ready on http/.test(log)) { clearTimeout(timer); resolve(); }
    };
    wrangler.stdout.on("data", onData);
    wrangler.stderr.on("data", onData);
    wrangler.once("exit", code => { clearTimeout(timer); reject(new Error(`wrangler dev exited ${code}:\n${log}`)); });
  });
  origin = `http://127.0.0.1:${port}`;
});

after(() => {
  if (wrangler?.exitCode === null) process.kill(-wrangler.pid, "SIGTERM");
  if (scratch) rmSync(scratch, { recursive: true, force: true });
  buildAssets(); // leave build/ as a production build of public/
});

async function request(pathname, method, headers = {}) {
  const response = await fetch(origin + pathname, { method, headers });
  return { response, body: Buffer.from(await response.arrayBuffer()) };
}

/**
 * Sends GET and HEAD; both must have the same status and wire headers, and HEAD no body.
 * Date and the hop-by-hop Connection/Keep-Alive headers (wrangler dev closes HEAD connections) are transport, not the Worker's.
 */
async function getAndHead(pathname, headers = {}) {
  const g = await request(pathname, "GET", headers);
  const h = await request(pathname, "HEAD", headers);
  const label = `${pathname} ${JSON.stringify(headers)}`;
  const wire = r => [...r.headers].filter(([name]) => !["date", "connection", "keep-alive"].includes(name));
  assert.equal(h.response.status, g.response.status, label);
  assert.deepEqual(wire(h.response), wire(g.response), label);
  assert.equal(h.body.length, 0, label);
  if (g.response.headers.has("content-length")) assert.equal(Number(g.response.headers.get("content-length")), g.body.length, label);
  return g;
}

test("serves exact single byte ranges with 206 and Content-Range, in any unit case", async () => {
  const n = poster.length;
  for (const [range, start, end] of [["bytes=0-15", 0, 15], ["BYTES=0-15", 0, 15], ["ByTeS=-16", n - 16, n - 1],
    ["bytes=-16", n - 16, n - 1], ["bytes=100-", 100, n - 1], ["bytes=0-", 0, n - 1], ["bytes=05-08", 5, 8], ["bytes=7-7", 7, 7],
    ["bytes=1-999999", 1, n - 1], ["bytes=-" + (n + 1), 0, n - 1], ["bytes=" + (n - 1) + "-", n - 1, n - 1]]) {
    const { response, body } = await getAndHead(POSTER, { Range: range });
    assert.equal(response.status, 206, range);
    assert.equal(response.headers.get("content-range"), `bytes ${start}-${end}/${n}`, range);
    assert.equal(response.headers.get("content-length"), String(end - start + 1), range);
    assert.equal(response.headers.get("accept-ranges"), "bytes", range);
    assert.equal(response.headers.get("content-type"), "image/webp", range);
    assert.match(response.headers.get("etag") ?? "", /^"[0-9a-f]{32}"$/, range);
    assert.equal(response.headers.get("cache-control"), "public, max-age=31536000, immutable", range);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff", range);
    assert.ok(body.equals(poster.subarray(start, end + 1)), range);
  }
  const tail = await getAndHead(VIDEO, { Range: "bytes=8000000-8000099" });
  assert.equal(tail.response.status, 206);
  assert.equal(tail.response.headers.get("content-range"), `bytes 8000000-8000099/${video.length}`);
  assert.ok(tail.body.equals(video.subarray(8000000, 8000100)));
});

test("serves the full body for absent, malformed and reversed ranges and 416 for unsatisfiable ones", async () => {
  for (const range of [undefined, "bytes=", "bytes=-", "bytes=0x10-20", "bytes=1e2-", "bytes=0-5,8-12", "bytes=-2junk",
    "bytes=17-2", "BYTES=17-2", "items=0-5", "bytes=9007199254740993-9007199254740992", `bytes=${HUGE}1-${HUGE}0`]) {
    const { response, body } = await getAndHead(POSTER, range === undefined ? {} : { Range: range });
    assert.equal(response.status, 200, String(range));
    assert.equal(response.headers.get("content-range"), null, String(range));
    assert.equal(response.headers.get("content-length"), String(poster.length), String(range));
    assert.equal(response.headers.get("accept-ranges"), "bytes", String(range));
    assert.equal(response.headers.get("cache-control"), "public, max-age=31536000, immutable", String(range));
    assert.ok(body.equals(poster), String(range));
  }
  for (const range of ["bytes=-0", "BYTES=-0", "bytes=" + poster.length + "-", "bytes=99999999-", `bytes=${HUGE}-`]) {
    const { response, body } = await getAndHead(POSTER, { Range: range });
    assert.equal(response.status, 416, range);
    assert.equal(response.headers.get("content-range"), `bytes */${poster.length}`, range);
    assert.equal(body.length, 0, range);
  }
});

test("evaluates If-None-Match lists and *, If-Match and If-Range against the asset's ETag", async () => {
  const etag = (await request(POSTER, "HEAD")).response.headers.get("etag");
  for (const inm of [etag, `W/${etag}`, `"other", ${etag}`, "*"]) {
    for (const range of [undefined, "bytes=0-15", "bytes=99999999-"]) {
      const headers = range ? { "If-None-Match": inm, Range: range } : { "If-None-Match": inm };
      const { response, body } = await getAndHead(POSTER, headers);
      assert.equal(response.status, 304, JSON.stringify(headers));
      assert.equal(response.headers.get("etag"), etag);
      assert.equal(body.length, 0);
    }
  }
  assert.equal((await getAndHead(POSTER, { "If-None-Match": '"other"', Range: "bytes=0-15" })).response.status, 206);
  assert.equal((await getAndHead(POSTER, { Range: "bytes=0-15", "If-Range": etag })).response.status, 206);
  for (const ifRange of ['"stale"', `W/${etag}`, "Wed, 21 Oct 2015 07:28:00 GMT"]) {
    const { response, body } = await getAndHead(POSTER, { Range: "bytes=0-15", "If-Range": ifRange });
    assert.equal(response.status, 200, ifRange);
    assert.equal(body.length, poster.length, ifRange);
  }
  assert.equal((await getAndHead(POSTER, { Range: "bytes=0-15", "If-Match": `"x", ${etag}` })).response.status, 206);
  assert.equal((await getAndHead(POSTER, { Range: "bytes=0-15", "If-Match": '"x"' })).response.status, 412);
});

test("serves ranges for percent-encoded, doubled-slash and nested paths", async () => {
  for (const pathname of ["/media/%61skpeer-lp-demo-poster.webp", "/%6Dedia/askpeer-lp-demo-poster.webp", "//media//askpeer-lp-demo-poster.webp"]) {
    const { response, body } = await getAndHead(pathname, { Range: "bytes=-16" });
    assert.equal(response.status, 206, pathname);
    assert.equal(response.headers.get("content-range"), `bytes ${poster.length - 16}-${poster.length - 1}/${poster.length}`, pathname);
    assert.ok(body.equals(poster.subarray(-16)), pathname);
  }
  for (const pathname of [NESTED, "/media/nested/%64eeper/clip.bin"]) {
    const { response, body } = await getAndHead(pathname, { Range: "bytes=8990-" });
    assert.equal(response.status, 206, pathname);
    assert.equal(response.headers.get("content-range"), "bytes 8990-8999/9000", pathname);
    assert.ok(body.equals(clip.subarray(8990)), pathname);
  }
  const missing = await getAndHead("/media/missing.bin", { Range: "bytes=0-15" });
  assert.equal(missing.response.status, 404);
});

test("edits made mid-request never pair new bytes with old range metadata", async () => {
  const served = path.join(ASSETS_DIR, VIDEO);
  const source = path.join(scratch, "public", VIDEO);
  for (const range of ["bytes=0-", "bytes=1000000-", "bytes=-2000000"]) {
    const response = await fetch(origin + VIDEO, { headers: { Range: range } });
    assert.equal(response.status, 206, range);
    const contentRange = response.headers.get("content-range");
    const [, start, end, total] = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(contentRange).map(Number);
    assert.equal(total, video.length, range);
    const reader = response.body.getReader();
    const chunks = [(await reader.read()).value];

    // Mid-response: change the source file, and try to change the served file in place and by rename.
    writeFileSync(source, Buffer.concat([Buffer.from("edited"), video]));
    // The snapshot is read-only (root ignores file modes, so only check as a normal user).
    if (process.getuid?.() !== 0) {
      assert.throws(() => writeFileSync(served, Buffer.from("edited")), { code: "EACCES" }, range);
      writeFileSync(path.join(scratch, "replacement.mp4"), Buffer.from("edited"));
      assert.throws(() => renameSync(path.join(scratch, "replacement.mp4"), served), { code: "EACCES" }, range);
    }

    for (let r = await reader.read(); !r.done; r = await reader.read()) chunks.push(r.value);
    const body = Buffer.concat(chunks);
    assert.equal(body.length, end - start + 1, range);
    assert.ok(body.equals(video.subarray(start, end + 1)), `${range} bytes match ${contentRange}`);
  }
  // Later requests still pair the served bytes with their own size.
  const after = await getAndHead(VIDEO, { Range: "bytes=-16" });
  assert.equal(after.response.headers.get("content-range"), `bytes ${video.length - 16}-${video.length - 1}/${video.length}`);
  assert.ok(after.body.equals(video.subarray(-16)));
  writeFileSync(source, video);
});

test("Chromium seeks the MP4 demo with partial responses", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const partial = [];
    page.on("response", response => {
      if (response.url().endsWith(VIDEO) && response.status() === 206) partial.push(response.headers()["content-range"]);
    });
    await page.goto(origin + POSTER);
    const result = await page.evaluate(async src => {
      const video = document.createElement("video");
      video.muted = true;
      video.preload = "auto";
      video.src = src;
      document.body.append(video);
      await new Promise((resolve, reject) => {
        video.addEventListener("loadedmetadata", resolve, { once: true });
        video.addEventListener("error", () => reject(new Error("media error " + video.error?.code)), { once: true });
      });
      const seekableEnd = video.seekable.length ? video.seekable.end(0) : 0;
      video.currentTime = 25;
      await new Promise(resolve => video.addEventListener("seeked", resolve, { once: true }));
      await new Promise(resolve => video.readyState >= 2 ? resolve() : video.addEventListener("loadeddata", resolve, { once: true }));
      return { duration: video.duration, seekableEnd, currentTime: video.currentTime, readyState: video.readyState };
    }, origin + VIDEO);
    assert.ok(Math.abs(result.duration - 28.13) < 0.1, JSON.stringify(result));
    assert.ok(result.seekableEnd > 28, "whole video is seekable: " + JSON.stringify(result));
    assert.ok(Math.abs(result.currentTime - 25) < 0.5, JSON.stringify(result));
    assert.ok(result.readyState >= 2, JSON.stringify(result));
    assert.ok(partial.length > 0, "Chromium received 206 responses");
    assert.ok(partial.every(range => new RegExp(`^bytes \\d+-\\d+/${video.length}$`).test(range)), partial.join(", "));
  } finally {
    await browser.close();
  }
});
