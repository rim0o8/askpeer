import { redactNested, redactWithPolicy } from "../../../../packages/cli/src/redaction-core.js";

export function redactServerText(input: string): string {
  return redactWithPolicy(input, "server");
}

export function redactServerDeep<T>(value: T): T {
  return redactNested(value, "server");
}

const fieldLimit = 65_536;
const totalLimit = 262_144;
const encoder = new TextEncoder();

export function textLimitError(input: unknown): string | null {
  let total = 0;
  const pending = [{ value: input, field: "request" }];
  while (pending.length) {
    const { value, field } = pending.pop()!;
    if (typeof value === "string") {
      const bytes = value.length > fieldLimit ? Infinity : encoder.encode(value).length;
      if (bytes > fieldLimit) return `${field} exceeds ${fieldLimit} UTF-8 bytes.`;
      total += bytes;
      if (total > totalLimit) return `Total request text exceeds ${totalLimit} UTF-8 bytes at ${field}.`;
    } else if (value && typeof value === "object") {
      for (const [key, child] of Object.entries(value)) {
        pending.push({ value: child, field: Array.isArray(value) ? `${field}[${key}]` : key.slice(0, 80) });
      }
    }
  }
  return null;
}
