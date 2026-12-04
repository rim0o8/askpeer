import { parseByteRange, resolveRangeSpec } from "./byte-range.js";
import { encodeMediaPath } from "./media-path.js";

/** The subset of the Workers Static Assets binding (`env.ASSETS`) used here. */
export interface AssetsBinding {
  fetch(request: Request): Promise<Response>;
}

type FixedLengthStreamConstructor = new (length: number) => TransformStream<Uint8Array, Uint8Array>;

// Validators and ranges are evaluated here; the asset server only ever sees a plain GET.
const CONDITIONAL_HEADERS = ["range", "if-range", "if-match", "if-none-match", "if-modified-since", "if-unmodified-since"];

/**
 * Serve a static asset with conditional requests and single byte ranges (RFC 9110 §13–14).
 *
 * Workers Static Assets ignores Range, only answers If-None-Match for a single exact ETag,
 * and its responses to the Worker carry no Content-Length. So the asset is fetched with a
 * plain GET; If-Match, If-None-Match and If-Range are evaluated against its ETag; and the
 * size needed for Content-Range is taken from Content-Length when present, or otherwise
 * measured by reading that response's body without buffering it. Sizes are never cached:
 * under wrangler dev an edited file keeps its old ETag, so only the bytes themselves are
 * trusted. The ranged body is then cut from a second fetch that must carry the same ETag
 * (on Cloudflare a content hash), or the full body is served with 200 instead. GET and HEAD
 * produce the same status and headers in every case.
 *
 * `pathname` is the decoded path from `mediaAssetPath`.
 */
export async function serveAssetWithRanges(request: Request, assets: AssetsBinding, pathname: string): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") return assets.fetch(request);
  return serve(request, assets, pathname, true);
}

async function serve(request: Request, assets: AssetsBinding, pathname: string, allowRange: boolean): Promise<Response> {
  const head = request.method === "HEAD";
  const url = new URL(request.url);
  url.pathname = encodeMediaPath(pathname);
  const forwarded = new Headers(request.headers);
  for (const name of CONDITIONAL_HEADERS) forwarded.delete(name);
  const fetchAsset = () => assets.fetch(new Request(url, { method: "GET", headers: forwarded }));

  let asset = await fetchAsset();
  if (asset.status !== 200) return withExactLength(asset, head);

  const etag = asset.headers.get("etag");
  const headers = new Headers(asset.headers);
  headers.delete("content-length");

  const ifMatch = request.headers.get("if-match");
  if (ifMatch !== null && !listMatches(ifMatch, etag, strongMatch)) {
    await asset.body?.cancel();
    return new Response(null, { status: 412, headers: { "Content-Length": "0" } });
  }
  const ifNoneMatch = request.headers.get("if-none-match");
  if (ifNoneMatch !== null && listMatches(ifNoneMatch, etag, weakMatch)) {
    await asset.body?.cancel();
    return new Response(null, { status: 304, headers });
  }

  headers.set("Accept-Ranges", "bytes");
  const range = request.headers.get("range");
  const spec = allowRange && range !== null && ifRangeMatches(request.headers.get("if-range"), etag)
    ? parseByteRange(range)
    : null;

  if (!spec) {
    // A full GET body passes through untouched; the runtime sends its exact length.
    if (!head) return new Response(asset.body, { status: 200, headers });
    headers.set("Content-Length", String(await sizeOf(asset)));
    return new Response(null, { status: 200, headers });
  }

  let size = contentLength(asset);
  if (size === null) {
    size = await sizeOf(asset);
    if (!head) {
      // The measurement consumed the body; cut the range from the same version or not at all.
      asset = await fetchAsset();
      if (asset.status !== 200 || etag === null || asset.headers.get("etag") !== etag) {
        await asset.body?.cancel();
        return serve(request, assets, pathname, false);
      }
    }
  }

  const resolved = resolveRangeSpec(spec, size);
  if (resolved === null || resolved === "unsatisfiable") {
    await asset.body?.cancel();
    headers.set("Content-Range", `bytes */${size}`);
    headers.set("Content-Length", "0");
    return new Response(null, { status: 416, headers });
  }

  const length = resolved.end - resolved.start + 1;
  headers.set("Content-Range", `bytes ${resolved.start}-${resolved.end}/${size}`);
  headers.set("Content-Length", String(length));
  if (head || !asset.body) {
    await asset.body?.cancel();
    return new Response(null, { status: 206, headers });
  }
  return new Response(sliceStream(asset.body, resolved.start, length, resolved.end === size - 1), { status: 206, headers });
}

/** Non-200 responses (404 etc.) are small; buffer them so GET and HEAD carry the same Content-Length. */
async function withExactLength(asset: Response, head: boolean): Promise<Response> {
  const body = new Uint8Array(await asset.arrayBuffer());
  const headers = new Headers(asset.headers);
  headers.set("Content-Length", String(body.length));
  return new Response(head ? null : body, { status: asset.status, headers });
}

function contentLength(asset: Response): number | null {
  const length = asset.headers.get("content-length");
  return length !== null && /^\d+$/.test(length) ? Number(length) : null;
}

/** The body's size: its Content-Length, or measured by reading (and consuming) the body without buffering it. */
async function sizeOf(asset: Response): Promise<number> {
  const known = contentLength(asset);
  if (known !== null) {
    await asset.body?.cancel();
    return known;
  }
  let size = 0;
  if (asset.body) {
    const reader = asset.body.getReader();
    for (let r = await reader.read(); !r.done; r = await reader.read()) size += r.value.byteLength;
    reader.releaseLock();
  }
  return size;
}

function entityTags(header: string): string[] | "*" {
  return header.trim() === "*" ? "*" : [...header.matchAll(/(?:W\/)?"[^"]*"/g)].map(m => m[0]);
}

const opaque = (tag: string) => (tag.startsWith("W/") ? tag.slice(2) : tag);
const weakMatch = (a: string, b: string) => opaque(a) === opaque(b);
const strongMatch = (a: string, b: string) => !a.startsWith("W/") && !b.startsWith("W/") && a === b;

// The asset exists (status 200), so `*` always matches.
function listMatches(header: string, etag: string | null, compare: (a: string, b: string) => boolean): boolean {
  const tags = entityTags(header);
  if (tags === "*") return true;
  return etag !== null && tags.some(tag => compare(tag, etag));
}

// If-Range uses strong comparison. A date never matches: Static Assets sends no Last-Modified.
function ifRangeMatches(ifRange: string | null, etag: string | null): boolean {
  if (ifRange === null) return true;
  return etag !== null && strongMatch(ifRange.trim(), etag);
}

/**
 * Pass through bytes [start, start + length) of `source`, reading only as far as the end of
 * the range and cancelling the rest. Memory stays bounded by one source chunk. If the body
 * ever disagreed with the measured size, the stream errors rather than completing with the
 * wrong bytes.
 */
function sliceStream(source: ReadableStream<Uint8Array>, start: number, length: number, atEnd: boolean): ReadableStream<Uint8Array> {
  const reader = source.getReader();
  let skip = start;
  let remaining = length;
  const slice = new ReadableStream<Uint8Array>({
    async pull(controller) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          controller.error(new Error("Asset body ended before the requested range."));
          return;
        }
        if (skip >= value.byteLength) {
          skip -= value.byteLength;
          continue;
        }
        const end = skip + remaining;
        const chunk = value.subarray(skip, end);
        skip = 0;
        remaining -= chunk.byteLength;
        controller.enqueue(chunk);
        if (remaining > 0) return;
        if (atEnd && (end < value.byteLength || !(await reader.read()).done)) {
          controller.error(new Error("Asset body is longer than its measured size."));
          await reader.cancel();
          return;
        }
        controller.close();
        await reader.cancel();
        return;
      }
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  }, { highWaterMark: 0 });

  // On Workers, FixedLengthStream makes the runtime send Content-Length instead of chunked encoding.
  const FixedLength = (globalThis as { FixedLengthStream?: FixedLengthStreamConstructor }).FixedLengthStream;
  return FixedLength ? slice.pipeThrough(new FixedLength(length)) : slice;
}
