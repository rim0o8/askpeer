import { resolveByteRange } from "./byte-range.js";

/** The subset of the Workers Static Assets binding (`env.ASSETS`) used here. */
export interface AssetsBinding {
  fetch(request: Request): Promise<Response>;
}

type FixedLengthStreamConstructor = new (length: number) => TransformStream<Uint8Array, Uint8Array>;

/**
 * Serve a static asset with single byte-range support.
 *
 * Workers Static Assets answers every GET with the full body and ignores `Range`. Its
 * responses to the Worker carry no Content-Length header (the length is only added when the
 * response is serialized), and HEAD responses on the edge carry none either. The asset is
 * therefore always fetched with GET and without range headers, its size comes from
 * Content-Length when present and otherwise from `sizes` (pathname → bytes, checked against
 * public/ by the Worker build gate), and the requested slice is cut from the body stream.
 * Conditional requests (If-None-Match) are still answered by the asset server, and all of
 * its headers (Cache-Control, ETag, Content-Type, `_headers` rules) are kept.
 */
export async function serveAssetWithRanges(
  request: Request,
  assets: AssetsBinding,
  sizes: Readonly<Record<string, number>>,
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") return assets.fetch(request);
  const head = request.method === "HEAD";

  const forwarded = new Headers(request.headers);
  forwarded.delete("range");
  forwarded.delete("if-range");
  const asset = await assets.fetch(new Request(request.url, { method: "GET", headers: forwarded }));

  const pathname = new URL(request.url).pathname;
  const size = parseContentLength(asset.headers.get("content-length"))
    ?? (Object.hasOwn(sizes, pathname) ? sizes[pathname]! : null);
  if (asset.status !== 200 || size === null) {
    if (!head) return asset;
    await asset.body?.cancel();
    return new Response(null, asset);
  }

  const headers = new Headers(asset.headers);
  headers.set("Accept-Ranges", "bytes");
  const range = ifRangeMatches(request.headers.get("if-range"), asset.headers.get("etag"))
    ? resolveByteRange(request.headers.get("range"), size)
    : null;

  if (range === null) {
    // A full GET body passes through untouched; the runtime sends its exact length.
    if (!head) return new Response(asset.body, { status: 200, headers });
    await asset.body?.cancel();
    headers.set("Content-Length", String(size));
    return new Response(null, { status: 200, headers });
  }

  if (range === "unsatisfiable") {
    await asset.body?.cancel();
    headers.delete("content-length");
    headers.set("Content-Range", `bytes */${size}`);
    return new Response(null, { status: 416, headers });
  }

  const length = range.end - range.start + 1;
  headers.set("Content-Range", `bytes ${range.start}-${range.end}/${size}`);
  headers.set("Content-Length", String(length));
  if (head || !asset.body) {
    await asset.body?.cancel();
    return new Response(null, { status: 206, headers });
  }
  return new Response(sliceStream(asset.body, range.start, length, range.end === size - 1), { status: 206, headers });
}

function parseContentLength(value: string | null): number | null {
  return value && /^\d+$/.test(value) ? Number(value) : null;
}

// If-Range uses strong comparison. Without a strong ETag to compare, serve the full body.
function ifRangeMatches(ifRange: string | null, etag: string | null): boolean {
  if (ifRange === null) return true;
  return etag !== null && !etag.startsWith("W/") && ifRange.trim() === etag;
}

/**
 * Pass through bytes [start, start + length) of `source`, reading only as far as the end of
 * the range and cancelling the rest. Memory stays bounded by one source chunk. When the range
 * should end at the end of the asset (`atEnd`), the stream is errored instead of closed if the
 * asset turns out longer, so a stale size can never be delivered as a complete response.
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
          controller.error(new Error("Asset body is longer than its recorded size."));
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
