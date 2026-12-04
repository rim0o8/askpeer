// End-to-end byte ranges against the Worker as wrangler dev builds and runs it, with the
// same Static Assets routing as production (`assets.run_worker_first`).
// pnpm install --frozen-lockfile && pnpm exec playwright-core install chromium
// pnpm test:worker   (WRANGLER="path/to/wrangler" reuses a local wrangler instead of pnpm dlx)
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const serverDir = fileURLToPath(new URL("../../", import.meta.url));
const poster = readFileSync(path.join(serverDir, "public/media/askpeer-lp-demo-poster.webp"));
const video = readFileSync(path.join(serverDir, "public/media/askpeer-lp-demo.mp4"));
const POSTER = "/media/askpeer-lp-demo-poster.webp";
const VIDEO = "/media/askpeer-lp-demo.mp4";

async function freePort() {
  const server = createServer().listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

let wrangler;
let origin;
let persist;

before(async () => {
  const [port, inspectorPort] = [await freePort(), await freePort()];
  persist = mkdtempSync(path.join(tmpdir(), "askpeer-wrangler-"));
  const args = ["dev", "--ip", "127.0.0.1", "--port", String(port), "--inspector-port", String(inspectorPort),
    "--persist-to", persist];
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
  if (persist) rmSync(persist, { recursive: true, force: true });
});

async function request(pathname, method, range) {
  const response = await fetch(origin + pathname, { method, headers: range === undefined ? {} : { Range: range } });
  return { response, body: Buffer.from(await response.arrayBuffer()) };
}

test("serves exact single byte ranges with 206 and Content-Range", async () => {
  const n = poster.length;
  for (const [range, start, end] of [["bytes=0-15", 0, 15], ["bytes=-16", n - 16, n - 1], ["bytes=100-", 100, n - 1],
    ["bytes=05-08", 5, 8], ["bytes=1-999999", 1, n - 1], ["bytes=-" + (n + 1), 0, n - 1], ["bytes=" + (n - 1) + "-", n - 1, n - 1]]) {
    for (const method of ["GET", "HEAD"]) {
      const { response, body } = await request(POSTER, method, range);
      const label = `${method} ${range}`;
      assert.equal(response.status, 206, label);
      assert.equal(response.headers.get("content-range"), `bytes ${start}-${end}/${n}`, label);
      assert.equal(response.headers.get("content-length"), String(end - start + 1), label);
      assert.equal(response.headers.get("accept-ranges"), "bytes", label);
      assert.equal(response.headers.get("content-type"), "image/webp", label);
      assert.match(response.headers.get("etag") ?? "", /^"[0-9a-f]{32}"$/, label);
      assert.equal(response.headers.get("cache-control"), "public, max-age=31536000, immutable", label);
      assert.equal(response.headers.get("x-content-type-options"), "nosniff", label);
      assert.ok(body.equals(method === "GET" ? poster.subarray(start, end + 1) : Buffer.alloc(0)), label);
    }
  }
  const tail = await request(VIDEO, "GET", "bytes=8000000-8000099");
  assert.equal(tail.response.status, 206);
  assert.equal(tail.response.headers.get("content-range"), `bytes 8000000-8000099/${video.length}`);
  assert.ok(tail.body.equals(video.subarray(8000000, 8000100)));
});

test("serves the full body for absent, empty and malformed ranges and 416 for unsatisfiable ones", async () => {
  for (const range of [undefined, "bytes=", "bytes=-", "bytes=0x10-20", "bytes=1e2-", "bytes=0-5,8-12", "bytes=-2junk"]) {
    for (const method of ["GET", "HEAD"]) {
      const { response, body } = await request(POSTER, method, range);
      const label = `${method} ${range}`;
      assert.equal(response.status, 200, label);
      assert.equal(response.headers.get("content-range"), null, label);
      assert.equal(response.headers.get("content-length"), String(poster.length), label);
      assert.equal(response.headers.get("accept-ranges"), "bytes", label);
      assert.equal(response.headers.get("cache-control"), "public, max-age=31536000, immutable", label);
      assert.ok(body.equals(method === "GET" ? poster : Buffer.alloc(0)), label);
    }
  }
  for (const range of ["bytes=-0", "bytes=" + poster.length + "-", "bytes=99999999-"]) {
    for (const method of ["GET", "HEAD"]) {
      const { response, body } = await request(POSTER, method, range);
      assert.equal(response.status, 416, `${method} ${range}`);
      assert.equal(response.headers.get("content-range"), `bytes */${poster.length}`);
      assert.equal(body.length, 0);
    }
  }
  const etag = (await request(POSTER, "HEAD")).response.headers.get("etag");
  const conditional = await fetch(origin + POSTER, { headers: { Range: "bytes=0-15", "If-None-Match": etag } });
  assert.equal(conditional.status, 304);
  const stale = await fetch(origin + POSTER, { headers: { Range: "bytes=0-15", "If-Range": '"stale"' } });
  assert.equal(stale.status, 200);
  assert.equal((await stale.arrayBuffer()).byteLength, poster.length);
});

test("Chromium seeks the MP4 demo with partial responses", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const partial = [];
    page.on("response", response => {
      if (response.url().endsWith(VIDEO) && response.status() === 206) partial.push(response.headers()["content-range"]);
    });
    await page.goto(origin + "/media/askpeer-lp-demo-poster.webp");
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
