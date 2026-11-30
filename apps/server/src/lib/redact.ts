import { redactNested, redactWithPolicy } from "../../../../packages/cli/src/redaction-core.js";

export function redactServerText(input: string): string {
  return redactWithPolicy(input, "server");
}

export function redactServerDeep<T>(value: T): T {
  return redactNested(value, "server");
}
