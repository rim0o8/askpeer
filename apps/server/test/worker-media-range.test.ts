import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { serveAssetWithRanges } from "../src/lib/media-assets.js";
import worker from "../src/worker.js";
// @ts-expect-error -- plain ESM helper shared with the Worker build gate
import { mediaSizeDrift } from "../scripts/media-sizes.mjs";

// In production, Workers Static Assets answers /media/* with the full body and ignores Range.
// The Worker must run first for /media/* and cut byte ranges itself.

const mediaDir = path.resolve(__dirname, "../public/media");
const poster = readFileSync(path.join(mediaDir, "askpeer-lp-demo-poster.webp"));
const video = readFileSync(path.join(mediaDir, "askpeer-lp-demo.mp4"));
const CHUNK = 4096;

/**
 * Mimics the Static Assets binding as seen from the Worker: no Range support and no
 * Content-Length header (the runtime adds it only when serializing the response).
 */
function fakeAssets() {
  const stats = { pulled: 0, cancelled: 0, requests: [] as Request[] };
  const etags = new Map<string, readonly [string, string, Buffer]>([
    ["/media/askpeer-lp-demo-poster.webp", ['"poster-etag"', "image/webp", poster]],
    ["/media/askpeer-lp-demo.mp4", ['"video-etag"', "video/mp4", video]],
  ]);
  const binding = {
    async fetch(request: Request) {
      stats.requests.push(request);
      const entry = etags.get(new URL(request.url).pathname);
      if (!entry) return new Response("Not Found", { status: 404 });
      const [etag, type, bytes] = entry;
      const headers = new Headers({
        "Content-Type": type,
        ETag: etag,
        "Cache-Control": "public, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
      });
      if (request.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
      if (request.method === "HEAD") return new Response(null, { status: 200, headers });
      let offset = 0;
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (offset >= bytes.length) return controller.close();
          const chunk = new Uint8Array(bytes.subarray(offset, offset + CHUNK));
          offset += chunk.length;
          stats.pulled += chunk.length;
          controller.enqueue(chunk);
        },
        cancel() { stats.cancelled++; },
      }, { highWaterMark: 0 });
      return new Response(body, { status: 200, headers });
    },
  };
  return { binding, stats };
}

async function get(pathname: string, init: RequestInit = {}) {
  const { binding, stats } = fakeAssets();
  // No DB binding: media must not depend on the D1 readiness gate.
  const response = await worker.fetch(new Request("https://askpeer.dev" + pathname, init), { ASSETS: binding });
  const body = Buffer.from(await response.arrayBuffer());
  return { response, body, stats };
}

const POSTER = "/media/askpeer-lp-demo-poster.webp";

describe("Worker /media/* byte ranges", () => {
  it("is routed to the Worker before static assets", () => {
    const config = JSON.parse(readFileSync(path.resolve(__dirname, "../wrangler.jsonc"), "utf8"));
    expect(config.assets.run_worker_first).toContain("/media/*");
  });

  it("serves the full body with 200 for absent, empty, malformed and multi-range headers", async () => {
    for (const range of [undefined, "bytes=", "bytes=-", "bytes=0x10-20", "bytes=1e2-", "bytes=+5-", "bytes=1-2-3",
      "bytes=0-5,8-12", "bytes=-2junk", "bytes=1-2.3", "items=0-5"]) {
      for (const method of ["GET", "HEAD"]) {
        const { response, body } = await get(POSTER, { method, headers: range === undefined ? {} : { Range: range } });
        expect(response.status, `${method} ${range}`).toBe(200);
        expect(response.headers.get("content-range")).toBeNull();
        expect(response.headers.get("accept-ranges")).toBe("bytes");
        expect(response.headers.get("content-type")).toBe("image/webp");
        expect(response.headers.get("etag")).toBe('"poster-etag"');
        expect(response.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
        expect(response.headers.get("x-content-type-options")).toBe("nosniff");
        if (method === "HEAD") expect(Number(response.headers.get("content-length"))).toBe(poster.length);
        expect(body.equals(method === "GET" ? poster : Buffer.alloc(0))).toBe(true);
      }
    }
  });

  it("serves start-end, open-ended and suffix ranges with 206 and exact bytes", async () => {
    const n = poster.length;
    for (const [header, start, end] of [["bytes=0-15", 0, 15], ["bytes=2-5", 2, 5], ["bytes=05-08", 5, 8],
      ["bytes=100-", 100, n - 1], ["bytes=1-999999", 1, n - 1], ["bytes=-16", n - 16, n - 1], ["bytes=-1", n - 1, n - 1],
      ["bytes=-" + n, 0, n - 1], ["bytes=-" + (n + 1), 0, n - 1], ["bytes=4095-4096", 4095, 4096],
      ["bytes=" + (n - 1) + "-", n - 1, n - 1]] as const) {
      for (const method of ["GET", "HEAD"]) {
        const { response, body } = await get(POSTER, { method, headers: { Range: header } });
        expect(response.status, `${method} ${header}`).toBe(206);
        expect(response.headers.get("content-range")).toBe(`bytes ${start}-${end}/${n}`);
        expect(Number(response.headers.get("content-length"))).toBe(end - start + 1);
        expect(response.headers.get("accept-ranges")).toBe("bytes");
        expect(response.headers.get("etag")).toBe('"poster-etag"');
        expect(response.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
        expect(body.equals(method === "GET" ? poster.subarray(start, end + 1) : Buffer.alloc(0))).toBe(true);
      }
    }
  });

  it("answers unsatisfiable ranges with 416 and bytes */size", async () => {
    for (const header of ["bytes=-0", "bytes=" + poster.length + "-", "bytes=99999999-", "bytes=5-2"]) {
      for (const method of ["GET", "HEAD"]) {
        const { response, body } = await get(POSTER, { method, headers: { Range: header } });
        expect(response.status, `${method} ${header}`).toBe(416);
        expect(response.headers.get("content-range")).toBe(`bytes */${poster.length}`);
        expect(body.length).toBe(0);
      }
    }
  });

  it("reads only up to the end of the range and cancels the rest of the asset", async () => {
    const { response, body, stats } = await get("/media/askpeer-lp-demo.mp4", { headers: { Range: "bytes=0-15" } });
    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe(`bytes 0-15/${video.length}`);
    expect(response.headers.get("content-type")).toBe("video/mp4");
    expect(body.equals(video.subarray(0, 16))).toBe(true);
    expect(stats.pulled).toBeLessThanOrEqual(CHUNK);
    expect(stats.cancelled).toBe(1);

    const mid = await get("/media/askpeer-lp-demo.mp4", { headers: { Range: "bytes=1000000-1010000" } });
    expect(mid.body.equals(video.subarray(1000000, 1010001))).toBe(true);
    expect(mid.stats.pulled).toBeLessThanOrEqual(1010001 + CHUNK);
  });

  it("strips Range from the asset request and honours If-Range and If-None-Match", async () => {
    const plain = await get(POSTER, { headers: { Range: "bytes=0-15", "If-Range": '"poster-etag"' } });
    expect(plain.response.status).toBe(206);
    expect(plain.stats.requests.every(r => r.method === "GET" && !r.headers.has("range") && !r.headers.has("if-range"))).toBe(true);

    const stale = await get(POSTER, { headers: { Range: "bytes=0-15", "If-Range": '"older"' } });
    expect(stale.response.status).toBe(200);
    expect(stale.body.equals(poster)).toBe(true);

    const notModified = await get(POSTER, { headers: { Range: "bytes=0-15", "If-None-Match": '"poster-etag"' } });
    expect(notModified.response.status).toBe(304);
    expect(notModified.response.headers.get("etag")).toBe('"poster-etag"');
  });

  it("records the size of every public/media file for the Worker bundle", () => {
    expect(mediaSizeDrift()).toEqual([]);
  });

  it("errors instead of completing a tail range when the asset outgrew its recorded size", async () => {
    const { binding } = fakeAssets();
    const response = await serveAssetWithRanges(
      new Request("https://askpeer.dev" + POSTER, { headers: { Range: "bytes=-16" } }),
      binding, { [POSTER]: poster.length - 10 });
    expect(response.status).toBe(206);
    await expect(response.arrayBuffer()).rejects.toThrow(/longer than its recorded size/);
  });

  it("prefers a Content-Length sent by the asset server over the recorded size", async () => {
    const response = await serveAssetWithRanges(
      new Request("https://askpeer.dev/media/other.bin", { headers: { Range: "bytes=-4" } }),
      { fetch: async () => new Response(new Uint8Array([1, 2, 3, 4, 5, 6]), { headers: { "Content-Length": "6" } }) }, {});
    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe("bytes 2-5/6");
    expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([3, 4, 5, 6]);
  });

  it("passes missing media through as 404", async () => {
    const { response } = await get("/media/missing.mp4", { headers: { Range: "bytes=0-15" } });
    expect(response.status).toBe(404);
    expect(response.headers.get("content-range")).toBeNull();
  });
});
