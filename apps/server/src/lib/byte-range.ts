/**
 * A syntactically valid single byte range: `first-last`, `first-` or `-suffix`. Positions are
 * BigInt so bounds of any length compare exactly (Number would round them).
 */
export type ByteRangeSpec = { first: bigint; last?: bigint } | { suffix: bigint };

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
  if (!rawFirst) return rawLast ? { suffix: BigInt(rawLast) } : null;
  const first = BigInt(rawFirst);
  if (!rawLast) return { first };
  const last = BigInt(rawLast);
  // A last position before the first is invalid (§14.1.1), not unsatisfiable, at any magnitude.
  return last < first ? null : { first, last };
}

export function resolveRangeSpec(spec: ByteRangeSpec | null, size: number): ResolvedByteRange {
  if (!spec) return null;
  const total = BigInt(size);
  if ("suffix" in spec) {
    if (spec.suffix === 0n || total === 0n) return "unsatisfiable";
    return { start: spec.suffix >= total ? 0 : size - Number(spec.suffix), end: size - 1 };
  }
  if (spec.first >= total) return "unsatisfiable";
  const end = spec.last === undefined || spec.last >= total ? size - 1 : Number(spec.last);
  return { start: Number(spec.first), end };
}

export function resolveByteRange(header: string | null | undefined, size: number): ResolvedByteRange {
  return resolveRangeSpec(parseByteRange(header), size);
}
