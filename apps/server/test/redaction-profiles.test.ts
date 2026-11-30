import { expect, it } from "vitest";
import { redactDeep } from "../../../packages/cli/src/redact.js";
import { redactServerDeep } from "../src/lib/redact.js";

it("preserves each package's env allowlist and inline assignment policy in nested input", () => {
  for (const key of ["VERCEL_ENV", "VERCEL_REGION", "NEXT_RUNTIME", "NEXT_PUBLIC_APP_NAME", "NEXT_PUBLIC_BASE_URL"]) {
    for (const value of ["sample", "日本語"]) {
      const input = { values: [key + " = " + value, "configured APP_SECRET=" + value + " today"] };
      expect(redactDeep(input)).toEqual(input);
      expect(redactServerDeep(input)).toEqual({ values: [key + " = [REDACTED]", "configured APP_SECRET=[REDACTED] today"] });
    }
  }
});
