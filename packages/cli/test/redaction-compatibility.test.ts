import { expect, it } from "vitest";
import { redactWithPolicy } from "../src/redaction-core.js";

// Reference recognizers from main (c98cfb5), used only on small synthetic fields.
const legacyUrl = /\b([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)(?:[^:@/\s'"]+:[^@/\s'"]+|:[A-Za-z0-9._~%!$&'()*+,;=-]+)@/;
const legacyJwt = /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/;
const legacyEnv = /^(\s*(?:export\s+)?)([A-Z][A-Z0-9_]+)(\s*=\s*)(['"]?)([^\r\n#]+?)\4(\s*(?:#.*)?)$/m;

for (const policy of ["cli", "server"] as const) {
  it(`preserves legacy URL and JWT coverage for ${policy}`, () => {
    for (const left of ["", "_", "x", "1", "8080", "id_token", "prefix-prefix"]) {
      for (const sep of ["", ".", "-", "+", " ", "/", "_", "--"]) {
        const prefix = left + sep;
        for (const scheme of ["redis", "postgres", "a+b", "a.b-c"]) {
          for (const auth of ["guest:fixture", ":fixture"]) {
            const input = prefix + scheme + "://" + auth + "@host";
            if (legacyUrl.test(input)) expect(redactWithPolicy(input, policy), input).not.toContain(auth + "@");
          }
        }
        const jwt = "eyJdocument00.eyJdocument00.signature";
        const input = prefix + jwt;
        if (legacyJwt.test(input)) expect(redactWithPolicy(input, policy), input).not.toContain(jwt);
      }
    }
  });

  it(`preserves legacy environment whitespace for ${policy}`, () => {
    for (const pad of [" ", "\u00a0", "\u3000", "\f", "\v", "\r\n"]) {
      for (const before of ["", pad, "export" + pad]) {
        for (const eq of ["=", pad + "=", "=" + pad]) {
          const input = before + "EXAMPLE_VALUE" + eq + "fixture-value";
          if (legacyEnv.test(input)) expect(redactWithPolicy(input, policy), JSON.stringify(input)).not.toContain("fixture-value");
        }
      }
    }
  });
}
