import { redactNested, redactWithPolicy } from "../../../../packages/cli/src/redaction-core.js";

export function redactServerText(input: string): string {
  return redactWithPolicy(input, "server");
}

export function redactServerDeep<T>(value: T): T {
  return redactNested(value, "server");
}

const fieldLimit = 65536;
const encoder = new TextEncoder();
export const fieldLimitError = "Each text field must be at most 65536 UTF-8 bytes.";

export function exceedsFieldLimit(input: unknown): boolean {
  const pending = [input];
  while (pending.length) {
    const item = pending.pop();
    if (typeof item === "string") {
      if (item.length > fieldLimit || (item.length > fieldLimit / 3 && encoder.encode(item).length > fieldLimit)) return true;
    } else if (item && typeof item === "object") {
      for (const value of Object.values(item)) pending.push(value);
    }
  }
  return false;
}
