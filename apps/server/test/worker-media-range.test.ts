import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { resolveByteRange } from "../src/lib/byte-range.js";
import worker from "../src/worker.js";

// In production, Workers Static Assets ignores Range. The Worker runs first and cuts byte
// ranges itself; these tests drive the Worker entrypoint with a binding that behaves like
// the asset server as the Worker sees it.

const mediaDir = path.resolve(__dirname, "../public/media");
const poster = readFileSync(path.join(mediaDir, "askpeer-lp-demo-poster.webp"));
const video = readFileSync(path.join(mediaDir, "askpeer-lp-demo.mp4"));
const CHUNK = 4096;
const POSTER = "/media/askpeer-lp-demo-poster.webp";
const IMMUTABLE = "public, max-age=31536000, immutable";

type Asset = { bytes: Uint8Array; type: string };
const etagOf = (bytes: Uint8Array) => `"${createHash("sha256").update(bytes).digest("hex").slice(0, 32)}"`;

// Same per-segment decoding and slash collapsing as the asset server.
const decodePath = (pathname: string) => pathname.split("/").map(segment => {
  try { return decodeURIComponent(segment); } catch { return segment; }
}).join("/").replace(/\/+/g, "/");

/**
 * Mimics the Static Assets binding as seen from the Worker: no Range support, no
 * Content-Length header (the runtime adds it only when serializing), percent-decoded
 * lookups, and If-None-Match handled only for a single exact ETag.
 */
function fakeAssets(extra: Record<string, Asset> = {}, { etagByPath = false } = {}) {
  const files = new Map<string, Asset>([
    [POSTER, { bytes: poster, type: "image/webp" }],
    ["/media/askpeer-lp-demo.mp4", { bytes: video, type: "video/mp4" }],
    ...Object.entries(extra),
  ]);
  const stats = { fetches: 0, pulled: 0, cancelled: 0, requests: [] as Request[] };
  const binding = {
    onFetch: undefined as undefined | ((n: number) => void),
    async fetch(request: Request) {
      stats.fetches++;
      stats.requests.push(request);
      binding.onFetch?.(stats.fetches);
      const file = files.get(decodePath(new URL(request.url).pathname));
      if (!file) return new Response(null, { status: 404 });
      // wrangler dev derives ETags from the path and build-time mtime, so an edited file keeps its ETag.
      const etag = etagByPath ? etagOf(new TextEncoder().encode(request.url)) : etagOf(file.bytes);
      const headers = new Headers({
        "Content-Type": file.type, ETag: etag, "Cache-Control": IMMUTABLE, "X-Content-Type-Options": "nosniff",
      });
      if (request.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
      if (request.method === "HEAD") return new Response(null, { status: 200, headers });
      const bytes = file.bytes;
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
  return { binding, stats, files };
}

async function send(assets: ReturnType<typeof fakeAssets>, pathname: string, init: RequestInit = {}) {
  // No DB binding: media must not depend on the D1 readiness gate.
  const response = await worker.fetch(new Request("https://askpeer.dev" + pathname, init), { ASSETS: assets.binding });
  return { response, body: Buffer.from(await response.arrayBuffer()) };
}
const get = (pathname: string, init: RequestInit = {}) => {
  const assets = fakeAssets();
  return send(assets, pathname, init).then(result => ({ ...result, stats: assets.stats }));
};

/** GET and HEAD must agree on status and every header; HEAD carries no body. */
async function getAndHead(pathname: string, headers: Record<string, string>, assets = fakeAssets()) {
  const g = await send(assets, pathname, { headers });
  const h = await send(assets, pathname, { method: "HEAD", headers });
  const label = `${pathname} ${JSON.stringify(headers)}`;
  expect(h.response.status, label).toBe(g.response.status);
  // Off Workers a streamed full GET body has no explicit Content-Length; the runtime adds it.
  const strip = (r: Response) => [...r.headers].filter(([k]) => !(k === "content-length" && r.status === 200));
  expect(strip(h.response), label).toEqual(strip(g.response));
  if (g.response.status === 200 || g.response.status === 206) {
    expect(Number(h.response.headers.get("content-length")), label).toBe(g.body.length);
  }
  expect(h.body.length, label).toBe(0);
  return g;
}

describe("resolveByteRange", () => {
  it("treats the range unit case-insensitively and ignores reversed bounds", () => {
    expect(resolveByteRange("BYTES=0-15", 100)).toEqual({ start: 0, end: 15 });
    expect(resolveByteRange("ByTeS=-16", 100)).toEqual({ start: 84, end: 99 });
    expect(resolveByteRange("bytes=17-2", 100)).toBeNull();
    expect(resolveByteRange("bytes=5-4", 100)).toBeNull();
    expect(resolveByteRange("bytes=5-5", 100)).toEqual({ start: 5, end: 5 });
    expect(resolveByteRange("bytes=100-", 100)).toBe("unsatisfiable");
    expect(resolveByteRange("bytes=100-50", 100)).toBeNull();
    expect(resolveByteRange("bytes=-0", 100)).toBe("unsatisfiable");
  });
});

describe("Worker /media/* byte ranges", () => {
  it("routes every request to the Worker first so one normalised path decides what is media", () => {
    const config = JSON.parse(readFileSync(path.resolve(__dirname, "../wrangler.jsonc"), "utf8"));
    expect(config.assets.run_worker_first).toBe(true);
    // The Worker forwards only /media/ to ASSETS, so public/ must not hold anything else.
    expect(readdirSync(path.resolve(__dirname, "../public")).sort()).toEqual(["_headers", "media"]);
  });

  it("serves the full body with 200 for absent, empty, malformed, reversed and multi-range headers", async () => {
    for (const range of [undefined, "bytes=", "bytes=-", "bytes=0x10-20", "bytes=1e2-", "bytes=+5-", "bytes=1-2-3",
      "bytes=0-5,8-12", "bytes=-2junk", "bytes=1-2.3", "items=0-5", "bytes=17-2", "BYTES=17-2"]) {
      const { response, body } = await getAndHead(POSTER, range === undefined ? {} : { Range: range });
      expect(response.status, `${range}`).toBe(200);
      expect(response.headers.get("content-range")).toBeNull();
      expect(response.headers.get("accept-ranges")).toBe("bytes");
      expect(response.headers.get("content-type")).toBe("image/webp");
      expect(response.headers.get("etag")).toBe(etagOf(poster));
      expect(response.headers.get("cache-control")).toBe(IMMUTABLE);
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect(body.equals(poster)).toBe(true);
    }
  });

  it("serves start-end, open-ended and suffix ranges with 206 and exact bytes, in any unit case", async () => {
    const n = poster.length;
    for (const [header, start, end] of [["bytes=0-15", 0, 15], ["BYTES=0-15", 0, 15], ["ByTeS=-16", n - 16, n - 1],
      ["bytes=2-5", 2, 5], ["bytes=05-08", 5, 8], ["bytes=7-7", 7, 7], ["bytes=100-", 100, n - 1], ["bytes=0-", 0, n - 1],
      ["bytes=1-999999", 1, n - 1], ["bytes=-16", n - 16, n - 1], ["bytes=-1", n - 1, n - 1], ["bytes=-" + n, 0, n - 1],
      ["bytes=-" + (n + 1), 0, n - 1], ["bytes=4095-4096", 4095, 4096], ["bytes=" + (n - 1) + "-", n - 1, n - 1]] as const) {
      const { response, body } = await getAndHead(POSTER, { Range: header });
      expect(response.status, header).toBe(206);
      expect(response.headers.get("content-range")).toBe(`bytes ${start}-${end}/${n}`);
      expect(Number(response.headers.get("content-length"))).toBe(end - start + 1);
      expect(response.headers.get("accept-ranges")).toBe("bytes");
      expect(response.headers.get("etag")).toBe(etagOf(poster));
      expect(response.headers.get("cache-control")).toBe(IMMUTABLE);
      expect(body.equals(poster.subarray(start, end + 1))).toBe(true);
    }
  });

  it("answers unsatisfiable ranges with 416 and bytes */size", async () => {
    for (const header of ["bytes=-0", "BYTES=-0", "bytes=" + poster.length + "-", "bytes=99999999-", "bytes=99999999-99999999"]) {
      const { response, body } = await getAndHead(POSTER, { Range: header });
      expect(response.status, header).toBe(416);
      expect(response.headers.get("content-range")).toBe(`bytes */${poster.length}`);
      expect(response.headers.get("content-length")).toBe("0");
      expect(body.length).toBe(0);
    }
  });

  it("answers If-None-Match with 304 for a matching list, a weak match or *, before evaluating Range", async () => {
    const etag = etagOf(poster);
    for (const inm of [etag, `W/${etag}`, `"other", ${etag}`, `W/"a" ,W/${etag}`, "*"]) {
      for (const range of [undefined, "bytes=0-15", "bytes=99999999-"]) {
        const headers: Record<string, string> = { "If-None-Match": inm };
        if (range) headers.Range = range;
        const { response, body } = await getAndHead(POSTER, headers);
        expect(response.status, `${inm} ${range}`).toBe(304);
        expect(response.headers.get("etag")).toBe(etag);
        expect(response.headers.get("cache-control")).toBe(IMMUTABLE);
        expect(response.headers.get("content-range")).toBeNull();
        expect(body.length).toBe(0);
      }
    }
    for (const inm of ['"other"', '"a", W/"b"']) {
      expect((await getAndHead(POSTER, { "If-None-Match": inm, Range: "bytes=0-15" })).response.status).toBe(206);
    }
  });

  it("applies If-Range only to a strong current ETag and If-Match before everything else", async () => {
    const etag = etagOf(poster);
    expect((await getAndHead(POSTER, { Range: "bytes=0-15", "If-Range": etag })).response.status).toBe(206);
    for (const ifRange of ['"older"', `W/${etag}`, "Wed, 21 Oct 2015 07:28:00 GMT"]) {
      const { response, body } = await getAndHead(POSTER, { Range: "bytes=0-15", "If-Range": ifRange });
      expect(response.status, ifRange).toBe(200);
      expect(body.equals(poster)).toBe(true);
    }
    // A matching If-None-Match wins over a stale If-Range.
    expect((await getAndHead(POSTER, { Range: "bytes=0-15", "If-Range": '"older"', "If-None-Match": etag })).response.status).toBe(304);
    for (const ifMatch of [etag, `"x", ${etag}`, "*"]) {
      expect((await getAndHead(POSTER, { Range: "bytes=0-15", "If-Match": ifMatch })).response.status, ifMatch).toBe(206);
    }
    for (const ifMatch of ['"x"', `W/${etag}`]) {
      const { response } = await getAndHead(POSTER, { Range: "bytes=0-15", "If-Match": ifMatch });
      expect(response.status, ifMatch).toBe(412);
    }
  });

  it("sends the asset server a plain GET so it never answers with its own partial or conditional status", async () => {
    const { stats } = await get(POSTER, { method: "HEAD", headers: {
      Range: "bytes=0-15", "If-Range": '"x"', "If-None-Match": '"y"', "If-Match": "*", "If-Modified-Since": "Wed, 21 Oct 2015 07:28:00 GMT",
    } });
    for (const request of stats.requests) {
      expect(request.method).toBe("GET");
      for (const name of ["range", "if-range", "if-none-match", "if-match", "if-modified-since", "if-unmodified-since"]) {
        expect(request.headers.has(name), name).toBe(false);
      }
    }
  });

  it("serves ranges for percent-encoded, doubled-slash and nested media paths", async () => {
    const clip = new Uint8Array(Array.from({ length: 9000 }, (_, i) => i % 251));
    const assets = fakeAssets({ "/media/nested/deeper/clip.bin": { bytes: clip, type: "application/octet-stream" } });
    for (const pathname of ["/media/%61skpeer-lp-demo-poster.webp", "/%6Dedia/askpeer-lp-demo-poster.webp",
      "//media//askpeer-lp-demo-poster.webp", "/media/askpeer-lp-demo-poster%2Ewebp"]) {
      const { response, body } = await getAndHead(pathname, { Range: "bytes=-16" }, assets);
      expect(response.status, pathname).toBe(206);
      expect(response.headers.get("content-range")).toBe(`bytes ${poster.length - 16}-${poster.length - 1}/${poster.length}`);
      expect(body.equals(poster.subarray(-16))).toBe(true);
    }
    for (const pathname of ["/media/nested/deeper/clip.bin", "/media/nested/%64eeper/clip.bin"]) {
      const { response, body } = await getAndHead(pathname, { Range: "bytes=8990-" }, assets);
      expect(response.status, pathname).toBe(206);
      expect(response.headers.get("content-range")).toBe("bytes 8990-8999/9000");
      expect([...body]).toEqual([...clip.subarray(8990)]);
    }
  });

  it("keeps paths that decode outside /media/ away from the asset binding", async () => {
    for (const pathname of ["/media/..%2F..%2Fwrangler.jsonc", "/media/%2e%2e/%2e%2e/package.json", "/mediax/a.webp"]) {
      const { response, stats } = await get(pathname, { headers: { Range: "bytes=0-15" } });
      expect(stats.fetches, pathname).toBe(0);
      expect([200, 206]).not.toContain(response.status);
    }
  });

  for (const etagByPath of [false, true]) {
    it(`derives sizes from the asset bytes, so a changed file gets a correct Content-Range (ETag ${etagByPath ? "unchanged" : "changed"})`, async () => {
      const assets = fakeAssets({ "/media/changing.bin": { bytes: new Uint8Array(1000).fill(1), type: "application/octet-stream" } }, { etagByPath });
      let first = await send(assets, "/media/changing.bin", { headers: { Range: "bytes=-10" } });
      expect(first.response.headers.get("content-range")).toBe("bytes 990-999/1000");
      for (const size of [1010, 990]) {
        const bytes = new Uint8Array(size).map((_, i) => i % 256);
        assets.files.set("/media/changing.bin", { bytes, type: "application/octet-stream" });
        for (const range of ["bytes=-10", "bytes=" + (size - 5) + "-", "bytes=100-199"]) {
          const { response, body } = await getAndHead("/media/changing.bin", { Range: range }, assets);
          const start = range === "bytes=-10" ? size - 10 : range === "bytes=100-199" ? 100 : size - 5;
          const end = range === "bytes=100-199" ? 199 : size - 1;
          expect(response.status, `${size} ${range}`).toBe(206);
          expect(response.headers.get("content-range")).toBe(`bytes ${start}-${end}/${size}`);
          expect([...body]).toEqual([...bytes.subarray(start, end + 1)]);
        }
        const full = await getAndHead("/media/changing.bin", {}, assets);
        expect(full.body.length).toBe(size);
        expect((await send(assets, "/media/changing.bin", { headers: { Range: `bytes=${size}-` } })).response.status).toBe(416);
      }
      first = await send(assets, "/media/changing.bin", { headers: { Range: "bytes=0-0" } });
      expect(first.response.headers.get("content-range")).toBe("bytes 0-0/990");
    });
  }

  it("falls back to the full new body with 200 when the asset changes while its size is measured", async () => {
    const before = new Uint8Array(500).fill(7);
    const after = new Uint8Array(800).fill(9);
    const assets = fakeAssets({ "/media/racing.bin": { bytes: before, type: "application/octet-stream" } });
    assets.binding.onFetch = n => { if (n === 2) assets.files.set("/media/racing.bin", { bytes: after, type: "application/octet-stream" }); };
    const { response, body } = await send(assets, "/media/racing.bin", { headers: { Range: "bytes=-10" } });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-range")).toBeNull();
    expect(response.headers.get("etag")).toBe(etagOf(after));
    expect(body.equals(Buffer.from(after))).toBe(true);
  });

  it("measures the size without buffering, then reads the slice only up to the end of the range", async () => {
    const assets = fakeAssets();
    const pulls: number[] = [];
    assets.binding.onFetch = () => pulls.push(assets.stats.pulled);
    const { response, body } = await send(assets, "/media/askpeer-lp-demo.mp4", { headers: { Range: "bytes=1000000-1010000" } });
    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe(`bytes 1000000-1010000/${video.length}`);
    expect(body.equals(video.subarray(1000000, 1010001))).toBe(true);
    expect(assets.stats.fetches).toBe(2);
    expect(pulls[1]).toBe(video.length);
    expect(assets.stats.pulled - pulls[1]!).toBeLessThanOrEqual(1010001 + CHUNK);
    expect(assets.stats.cancelled).toBe(1);
  });

  it("passes missing media through as 404 with matching GET and HEAD headers", async () => {
    const { response } = await getAndHead("/media/missing.mp4", { Range: "bytes=0-15" });
    expect(response.status).toBe(404);
    expect(response.headers.get("content-range")).toBeNull();
  });
});
