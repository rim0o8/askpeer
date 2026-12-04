import { parseByteRange, resolveRangeSpec } from "./byte-range.js";
import { encodeMediaPath } from "./media-path.js";

/** Decoded asset path → size and the asset server's ETag (without quotes) for those exact bytes. */
export type AssetManifest = Record<string, { size: number; etag: string }>;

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
 * and its responses to the Worker carry no Content-Length. So each request makes exactly one
 * plain GET to the asset server and:
 * - evaluates If-Match, If-None-Match and If-Range against the response's ETag;
 * - takes the size from the build-time `manifest` only when the response's ETag equals the
 *   ETag recorded for those exact bytes (a content hash on Cloudflare). Any other version is
 *   served whole with 200 and without range metadata, so a size can never describe other bytes;
 * - cuts a range from that one response body, reading only up to the end of the range.
 * The body is never scanned to learn its size. GET and HEAD produce the same status and
 * headers in every case.
 *
 * `pathname` is the decoded path from `mediaAssetPath`.
 */
export async function serveAssetWithRanges(
  request: Request,
  assets: AssetsBinding,
  pathname: string,
  manifest: AssetManifest,
  waitUntil?: (promise: Promise<unknown>) => void,
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") return assets.fetch(request);
  const head = request.method === "HEAD";

  const url = new URL(request.url);
  url.pathname = encodeMediaPath(pathname);
  const forwarded = new Headers(request.headers);
  for (const name of CONDITIONAL_HEADERS) forwarded.delete(name);
  const asset = await assets.fetch(new Request(url, { method: "GET", headers: forwarded }));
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

  const recorded = Object.hasOwn(manifest, pathname) ? manifest[pathname]! : null;
  if (recorded === null || etag !== `"${recorded.etag}"`) {
    // Not the version the build recorded: serve it whole, without range metadata. The body
    // passes through a plain stream so neither GET nor HEAD states an unverified length.
    if (head || !asset.body) {
      await asset.body?.cancel();
      return new Response(null, { status: 200, headers });
    }
    return new Response(asset.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>()), { status: 200, headers });
  }

  const size = recorded.size;
  headers.set("Accept-Ranges", "bytes");
  const range = request.headers.get("range");
  const resolved = range !== null && ifRangeMatches(request.headers.get("if-range"), etag)
    ? resolveRangeSpec(parseByteRange(range), size)
    : null;

  if (resolved === null) {
    headers.set("Content-Length", String(size));
    if (head || !asset.body) {
      await asset.body?.cancel();
      return new Response(null, { status: 200, headers });
    }
    return new Response(asset.body, { status: 200, headers });
  }

  if (resolved === "unsatisfiable") {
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
  const body = sliceStream(asset.body, resolved.start, length, resolved.end === size - 1, waitUntil);
  return new Response(body, { status: 206, headers });
}

/** Non-200 responses (404 etc.) are small; buffer them so GET and HEAD carry the same Content-Length. */
async function withExactLength(asset: Response, head: boolean): Promise<Response> {
  const body = new Uint8Array(await asset.arrayBuffer());
  const headers = new Headers(asset.headers);
  headers.set("Content-Length", String(body.length));
  return new Response(head ? null : body, { status: asset.status, headers });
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
 * Pass through bytes [start, start + length) of `source`, reading the asset only up to the
 * end of the range and cancelling the rest; memory stays bounded by one 1 MiB buffer.
 *
 * Where the runtime offers a BYOB reader (Workers' asset bodies are byte streams), the prefix
 * is dropped through one reused buffer that stops exactly at `start`. A range that runs to the
 * end of the asset (`toEnd`, e.g. Chromium's `bytes=N-`) then hands the rest of the body to a
 * native pipe, and a bounded range is read in exact pieces. Other streams use plain chunks.
 * The ETag check guarantees the body has the recorded size; if it were ever shorter, the
 * stream errors rather than completing with missing bytes.
 */
function sliceStream(
  source: ReadableStream<Uint8Array>,
  start: number,
  length: number,
  toEnd: boolean,
  waitUntil?: (promise: Promise<unknown>) => void,
): ReadableStream<Uint8Array> {
  // On Workers, FixedLengthStream makes the runtime send Content-Length instead of chunked encoding.
  const FixedLength = (globalThis as { FixedLengthStream?: FixedLengthStreamConstructor }).FixedLengthStream;
  const { readable, writable } = FixedLength ? new FixedLength(length) : new TransformStream<Uint8Array, Uint8Array>();
  let byob: ReadableStreamBYOBReader | null = null;
  try {
    byob = source.getReader({ mode: "byob" });
  } catch {
    // Not a byte stream.
  }
  const pump = byob ? pumpBytes(source, byob, writable, start, length, toEnd) : pumpChunks(source, writable, start, length);
  waitUntil?.(pump);
  return readable;
}

const BUFFER_SIZE = 1 << 20;
const ENDED_EARLY = "Asset body ended before the requested range.";

async function pumpBytes(
  source: ReadableStream<Uint8Array>,
  reader: ReadableStreamBYOBReader,
  writable: WritableStream<Uint8Array>,
  start: number,
  length: number,
  toEnd: boolean,
): Promise<void> {
  try {
    let buffer = new Uint8Array(Math.max(1, Math.min(BUFFER_SIZE, start)));
    for (let left = start; left > 0;) {
      const { done, value } = await reader.read(new Uint8Array(buffer.buffer, 0, Math.min(buffer.byteLength, left)));
      if (done || !value) throw new Error(ENDED_EARLY);
      left -= value.byteLength;
      buffer = new Uint8Array(value.buffer);
    }
    if (toEnd) {
      // The rest of the body is exactly the rest of the range.
      reader.releaseLock();
      await source.pipeTo(writable);
      return;
    }
    const writer = writable.getWriter();
    try {
      for (let left = length; left > 0;) {
        // A fresh buffer per piece: a written chunk belongs to the response until it is sent.
        const { done, value } = await reader.read(new Uint8Array(Math.min(BUFFER_SIZE, left)));
        if (done || !value) throw new Error(ENDED_EARLY);
        left -= value.byteLength;
        await writer.write(value);
      }
      await writer.close();
    } catch (error) {
      await writer.abort(error).catch(() => {});
      throw error;
    }
    await reader.cancel();
  } catch (error) {
    await reader.cancel(error).catch(() => {});
    await writable.abort(error).catch(() => {});
  }
}

async function pumpChunks(
  source: ReadableStream<Uint8Array>,
  writable: WritableStream<Uint8Array>,
  start: number,
  length: number,
): Promise<void> {
  const reader = source.getReader();
  const writer = writable.getWriter();
  try {
    let skip = start;
    for (let left = length; left > 0;) {
      const { done, value } = await reader.read();
      if (done) throw new Error(ENDED_EARLY);
      if (skip >= value.byteLength) {
        skip -= value.byteLength;
        continue;
      }
      const piece = value.subarray(skip, skip + left);
      skip = 0;
      left -= piece.byteLength;
      await writer.write(piece);
    }
    await writer.close();
    await reader.cancel();
  } catch (error) {
    await writer.abort(error).catch(() => {});
    await reader.cancel(error).catch(() => {});
  }
}
