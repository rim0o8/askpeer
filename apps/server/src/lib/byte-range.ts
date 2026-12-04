/**
 * A single `Range: bytes=` request resolved against a representation of `size` bytes.
 * - `null`: no usable range (absent, empty, malformed or multi-range); serve the full body with 200.
 * - `"unsatisfiable"`: a well-formed range outside the body; answer 416 with `Content-Range: bytes *\/size`.
 * - `{ start, end }`: inclusive offsets to serve with 206.
 */
export type ResolvedByteRange = { start: number; end: number } | "unsatisfiable" | null;

// Only decimal digits are accepted on either side, and only one range spec.
const SINGLE_RANGE = /^bytes=(\d*)-(\d*)$/;

export function resolveByteRange(header: string | null | undefined, size: number): ResolvedByteRange {
  const match = SINGLE_RANGE.exec(header ?? "");
  if (!match) return null;
  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return null;
  const start = rawStart ? Number(rawStart) : Math.max(0, size - Number(rawEnd));
  const end = rawStart && rawEnd ? Math.min(Number(rawEnd), size - 1) : size - 1;
  if (start > end || start >= size) return "unsatisfiable";
  return { start, end };
}
