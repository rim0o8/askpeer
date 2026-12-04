// End-to-end byte ranges against the Worker as wrangler dev builds and runs it, with the
// same launcher and Static Assets routing as production (`assets.run_worker_first`).
// pnpm install --frozen-lockfile && pnpm exec playwright-core install chromium
// pnpm test:worker
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { productionEtag } from "../../scripts/build-assets.mjs";

const serverDir = fileURLToPath(new URL("../../", import.meta.url));
const poster = readFileSync(path.join(serverDir, "public/media/askpeer-lp-demo-poster.webp"));
const video = readFileSync(path.join(serverDir, "public/media/askpeer-lp-demo.mp4"));
const POSTER = "/media/askpeer-lp-demo-poster.webp";
const VIDEO = "/media/askpeer-lp-demo.mp4";
const NESTED = "/media/nested/deeper/clip.bin";
const clip = Buffer.from(Array.from({ length: 9000 }, (_, i) => i % 251));
const HUGE = "9".repeat(351);
const env = { ...process.env, WRANGLER_SEND_METRICS: "false" };

function fixture(root) {
  const cwd = path.join(root, "apps/server");
  mkdirSync(cwd, { recursive: true });
  for (const file of ["scripts", "src", "package.json", "tsconfig.json", "wrangler.jsonc", "public"]) {
    cpSync(path.join(serverDir, file), path.join(cwd, file), { recursive: true });
  }
  cpSync(path.join(serverDir, "../../tsconfig.base.json"), path.join(root, "tsconfig.base.json"));
  mkdirSync(path.join(root, "packages"));
  symlinkSync(path.join(serverDir, "../../packages/cli"), path.join(root, "packages/cli"), "dir");
  symlinkSync(path.join(serverDir, "node_modules"), path.join(cwd, "node_modules"), "dir");
  return cwd;
}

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
let devDir;

async function startDev(cwd, { direct = false } = {}) {
  const [port, inspectorPort] = [await freePort(), await freePort()];
  const [command, ...script] = direct ? [process.execPath, "scripts/run-worker.mjs"] : ["pnpm", "run", "dev:worker"];
  const args = [...script, "--ip", "127.0.0.1", "--port", String(port), "--inspector-port", String(inspectorPort),
    "--persist-to", path.join(cwd, `state-${port}`)];
  const child = spawn(command, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"], detached: true });
  const closed = new Promise(resolve => child.once("close", (code, signal) => resolve({ code, signal })));
  const stop = async (signal = "SIGTERM", group = true) => {
    try { process.kill(group ? -child.pid : child.pid, signal); }
    catch (error) { if (error.code !== "ESRCH") throw error; }
    const timer = AbortSignal.timeout(5_000);
    return Promise.race([closed, new Promise((_, reject) => {
      timer.addEventListener("abort", () => reject(new Error(`Wrangler did not stop after ${signal}`)), { once: true });
    })]);
  };
  let log = "";
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("wrangler dev did not start:\n" + log)), 180_000);
      const onData = chunk => {
        log += chunk;
        if (/Ready on http/.test(log)) { clearTimeout(timer); resolve(); }
      };
      child.stdout.on("data", onData);
      child.stderr.on("data", onData);
      child.once("exit", code => { clearTimeout(timer); reject(new Error(`wrangler dev exited ${code}:\n${log}`)); });
      child.once("error", error => { clearTimeout(timer); reject(error); });
    });
  } catch (error) {
    if (child.pid) await stop();
    throw error;
  }
  return { origin: `http://127.0.0.1:${port}`, stop };
}

before(async () => {
  scratch = mkdtempSync(path.join(tmpdir(), "askpeer-wrangler-"));
  devDir = fixture(scratch);
  mkdirSync(path.join(devDir, "public/media/nested/deeper"), { recursive: true });
  writeFileSync(path.join(devDir, "public", NESTED), clip);
  wrangler = await startDev(devDir);
  origin = wrangler.origin;
});

function cleanupFixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), "askpeer-worker-cleanup-"));
  const cwd = fixture(root);
  const build = path.join(cwd, "build");
  t.after(() => {
    if (existsSync(build)) execFileSync("chmod", ["-R", "u+w", build]);
    rmSync(root, { recursive: true, force: true });
  });
  return { cwd, build };
}

for (const [signal, exitCode] of [["SIGINT", 130], ["SIGTERM", 143]]) {
  test(`${signal} during snapshot creation removes the partial copy`, t => {
    const { cwd, build } = cleanupFixture(t);
    const preload = path.join(cwd, "interrupt.cjs");
    // Interrupt precisely at the copy boundary in both the synchronous and async implementations.
    writeFileSync(preload, `
      const fs = require("node:fs");
      const promises = require("node:fs/promises");
      const { syncBuiltinESMExports } = require("node:module");
      const { setImmediate } = require("node:timers/promises");
      const [copySync, copy] = [fs.cpSync, promises.cp];
      function interrupt(source, target) {
        fs.mkdirSync(target);
        fs.writeFileSync(target + "/partial", "partial snapshot");
        process.kill(process.pid, ${JSON.stringify(signal)});
      }
      fs.cpSync = (source, target, ...args) => {
        interrupt(source, target);
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
        return copySync(source, target, ...args);
      };
      promises.cp = async (source, target, ...args) => {
        interrupt(source, target);
        await setImmediate();
        return copy(source, target, ...args);
      };
      syncBuiltinESMExports();
    `);
    const result = spawnSync(process.execPath, ["scripts/run-worker.mjs"], {
      cwd, env: { ...env, NODE_OPTIONS: `--require=${preload}` }, timeout: 10_000,
    });
    assert.ok(result.status === exitCode || result.signal === signal, String(result.stderr));
    assert.deepEqual(readdirSync(build), []);
  });
}

for (const group of [true, false]) {
  test(`SIGHUP to the ${group ? "terminal process group" : "launcher alone"} stops dev and cleans up`, async t => {
    const { cwd, build } = cleanupFixture(t);
    const dev = await startDev(cwd, { direct: true });
    try {
      await dev.stop("SIGHUP", group);
      assert.deepEqual(readdirSync(build), []);
      await assert.rejects(fetch(dev.origin + POSTER, { signal: AbortSignal.timeout(2_000) }));
    } finally {
      await dev.stop();
    }
  });
}

test("a new invocation reaps a dead owner's snapshot and preserves live snapshots", async t => {
  const { cwd, build } = cleanupFixture(t);
  const doomed = await startDev(cwd, { direct: true });
  const [stale] = readdirSync(build);
  await doomed.stop("SIGKILL");
  chmodSync(path.join(build, stale, "assets"), 0o555);
  const active = await startDev(cwd);
  try {
    assert.equal(existsSync(path.join(build, stale)), false);
    const [live] = readdirSync(build);
    const next = await startDev(cwd);
    try {
      assert.ok(existsSync(path.join(build, live)));
      const response = await fetch(active.origin + POSTER, { headers: { Range: "bytes=0-3" } });
      assert.equal(response.status, 206);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), poster.subarray(0, 4));
    } finally {
      await next.stop();
    }
  } finally {
    await active.stop();
  }
});

test("rm -rf can remove build/ after a launcher is killed", async t => {
  const { cwd, build } = cleanupFixture(t);
  const dev = await startDev(cwd, { direct: true });
  await dev.stop("SIGKILL");
  assert.ok(readdirSync(build).length > 0);
  execFileSync("rm", ["-rf", build]);
  assert.equal(existsSync(build), false);
});

test("a fresh asset build cannot change bytes served by an already running dev session", async () => {
  const headers = { Range: "bytes=0-3" };
  const before = await getAndHead(NESTED, headers);
  assert.equal(before.response.status, 206);
  assert.deepEqual(before.body, clip.subarray(0, 4));
  const assertOriginal = async () => {
    const result = await getAndHead(NESTED, headers);
    assert.equal(result.response.status, 206);
    assert.equal(result.response.headers.get("etag"), before.response.headers.get("etag"));
    assert.equal(result.response.headers.get("content-range"), before.response.headers.get("content-range"));
    assert.deepEqual(result.body, before.body, "the original ETag and length must still describe the original bytes");
  };

  const source = path.join(devDir, "public", NESTED);
  const replacement = Buffer.concat([Buffer.from("new bytes"), clip]);
  writeFileSync(source, replacement);
  try {
    execFileSync("pnpm", ["run", "assets"], { cwd: devDir });
    await assertOriginal();
    const second = await startDev(devDir);
    try {
      const response = await fetch(second.origin + NESTED, { headers });
      assert.equal(response.status, 206);
      assert.notEqual(response.headers.get("etag"), before.response.headers.get("etag"));
      assert.equal(response.headers.get("content-range"), `bytes 0-3/${replacement.length}`);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), replacement.subarray(0, 4));
      await assertOriginal();
    } finally {
      await second.stop();
    }
    await assertOriginal();
  } finally {
    writeFileSync(source, clip);
  }
});

test("a second deploy can build before the first deploy reads assets without changing its upload", t => {
  const root = mkdtempSync(path.join(tmpdir(), "askpeer-deploy-race-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = fixture(root);

  const first = Buffer.from("first deploy");
  const second = Buffer.from("different bytes in the second deploy");
  const source = path.join(cwd, "public/media/race.bin");
  const observed = path.join(root, "observed-");
  writeFileSync(source, first);
  const deployArgs = ["run", "deploy:worker", "--dry-run", "--outdir"];
  const preload = path.join(root, "pause.cjs");
  // The pinned Wrangler hashes the asset files after bundling. Start B at A's first
  // hash read, wait for B to finish, then let A read the path it chose at startup.
  writeFileSync(preload, `
    const fs = require("node:fs");
    const { execFileSync } = require("node:child_process");
    const { syncBuiltinESMExports } = require("node:module");
    const read = fs.readFileSync;
    let paused = false;
    fs.readFileSync = (file, ...args) => {
      if (!paused && process.argv[1]?.endsWith("wrangler-dist/cli.js") &&
          typeof file === "string" && file.endsWith("/assets/media/race.bin")) {
        paused = true;
        const secondRun = process.env.ASKPEER_TEST_SECOND_DEPLOY === "1";
        if (!secondRun) {
          fs.writeFileSync(${JSON.stringify(source)}, ${JSON.stringify(second.toString())});
          const env = { ...process.env, ASKPEER_TEST_SECOND_DEPLOY: "1" };
          execFileSync("pnpm", ${JSON.stringify([...deployArgs, path.join(root, "second")])}, { env });
        }
        const bytes = read(file, ...args);
        const output = ${JSON.stringify(observed)} + (secondRun ? "second" : "first");
        fs.writeFileSync(output, JSON.stringify({ file, bytes: bytes.toString("base64") }));
        return bytes;
      }
      return read(file, ...args);
    };
    syncBuiltinESMExports();
  `);
  const out = path.join(root, "first");
  execFileSync("pnpm", [...deployArgs, out], { cwd, env: { ...env, NODE_OPTIONS: `--require=${preload}` }, timeout: 60_000 });
  const bundle = dir => readFileSync(path.join(dir, readdirSync(dir).find(file => file.endsWith(".js"))), "utf8");
  assert.ok(bundle(out).includes(productionEtag(first, source)), "the first Worker bundled the first manifest");
  assert.ok(bundle(path.join(root, "second")).includes(productionEtag(second, source)), "the second Worker bundled the second manifest");
  const firstRead = JSON.parse(readFileSync(observed + "first", "utf8"));
  const secondRead = JSON.parse(readFileSync(observed + "second", "utf8"));
  assert.deepEqual(Buffer.from(firstRead.bytes, "base64"), first, "the upload hash must be computed from the first Worker's bytes");
  assert.deepEqual(Buffer.from(secondRead.bytes, "base64"), second);
  assert.notEqual(firstRead.file, secondRead.file);
  assert.deepEqual(readdirSync(path.join(cwd, "build")), [], "both snapshots are removed after Wrangler exits");
});

after(async () => {
  await wrangler?.stop();
  if (scratch) rmSync(scratch, { recursive: true, force: true });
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
  const buildDir = path.join(devDir, "build");
  const snapshot = readdirSync(buildDir).find(file => file.startsWith("worker-"));
  const served = path.join(buildDir, snapshot, "assets", VIDEO);
  const source = path.join(devDir, "public", VIDEO);
  for (const range of ["bytes=0-", "bytes=1000000-", "bytes=-2000000"]) {
    const response = await fetch(origin + VIDEO, { headers: { Range: range } });
    assert.equal(response.status, 206, range);
    const contentRange = response.headers.get("content-range");
    const [, start, end, total] = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(contentRange).map(Number);
    assert.equal(total, video.length, range);
    const reader = response.body.getReader();
    const chunks = [(await reader.read()).value];

    // Mid-response: change the source file and try to overwrite the served file.
    writeFileSync(source, Buffer.concat([Buffer.from("edited"), video]));
    // Snapshot files are read-only (root ignores file modes).
    if (process.getuid?.() !== 0) {
      assert.throws(() => writeFileSync(served, Buffer.from("edited")), { code: "EACCES" }, range);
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
