/** A syntactically valid single byte range: `first-last`, `first-` or `-suffix`. */
export type ByteRangeSpec = { first: number; last?: number } | { suffix: number };

/**
 * A single `Range: bytes=` request resolved against a representation of `size` bytes.
 * - `null`: no usable range (absent, empty, malformed, reversed or multi-range); serve the full body with 200.
 * - `"unsatisfiable"`: a valid range outside the body; answer 416 with `Content-Range: bytes *\/size`.
 * - `{ start, end }`: inclusive offsets to serve with 206.
 */
export type ResolvedByteRange = { start: number; end: number } | "unsatisfiable" | null;

// RFC 9110 §14.1: the range unit is case-insensitive. Only decimal digits are accepted on
// either side, and only one range spec; a server may ignore any other Range header.
const SINGLE_RANGE = /^bytes=(\d*)-(\d*)$/i;

/** Parses a Range header without knowing the representation's size. Invalid ranges yield null. */
export function parseByteRange(header: string | null | undefined): ByteRangeSpec | null {
  const match = SINGLE_RANGE.exec(header ?? "");
  if (!match) return null;
  const [, rawFirst, rawLast] = match;
  if (!rawFirst) return rawLast ? { suffix: Number(rawLast) } : null;
  const first = Number(rawFirst);
  if (!rawLast) return { first };
  const last = Number(rawLast);
  // A last position before the first is invalid (§14.1.1), not unsatisfiable.
  return last < first ? null : { first, last };
}

export function resolveRangeSpec(spec: ByteRangeSpec | null, size: number): ResolvedByteRange {
  if (!spec) return null;
  if ("suffix" in spec) {
    return spec.suffix > 0 && size > 0 ? { start: Math.max(0, size - spec.suffix), end: size - 1 } : "unsatisfiable";
  }
  if (spec.first >= size) return "unsatisfiable";
  return { start: spec.first, end: Math.min(spec.last ?? size - 1, size - 1) };
}

export function resolveByteRange(header: string | null | undefined, size: number): ResolvedByteRange {
  return resolveRangeSpec(parseByteRange(header), size);
}
