import { redactNested, redactWithPolicy } from "./redaction-core.js";
export { shannonEntropy } from "./redaction-core.js";

export function redactText(input: string): string {
  return redactWithPolicy(input, "cli");
}

export function redactDeep<T>(value: T): T {
  return redactNested(value, "cli");
}
