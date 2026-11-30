import { describe, expect, it } from "vitest";
import { redactDeep, redactText } from "../src/redact.js";

const joinParts = (sep: string, ...parts: string[]): string => parts.join(sep);

describe("local secret redaction (packages/cli/src/redact.ts)", () => {
  it("redacts .env KEY=value and export KEY=... secrets while keeping safe config flags", () => {
    const fakeWhsec = joinParts("_", "whsec", "test", "secret", "value", "12345");
    const input = [
      "NODE_ENV=production",
      "PORT=3000",
      "DATABASE_SECRET=my_super_secret_db_pw",
      `export STRIPE_WEBHOOK_SECRET="${fakeWhsec}"`,
      "CUSTOM_INTERNAL_CRED=topSecretVal987",
      "DEBUG=true",
    ].join("\n");

    const out = redactText(input);
    expect(out).toContain("NODE_ENV=production");
    expect(out).toContain("PORT=3000");
    expect(out).toContain("DEBUG=true");
    expect(out).toContain("DATABASE_SECRET=[REDACTED]");
    expect(out).toContain('export STRIPE_WEBHOOK_SECRET="[REDACTED]"');
    expect(out).toContain("CUSTOM_INTERNAL_CRED=[REDACTED]");
    expect(out).not.toContain("my_super_secret_db_pw");
    expect(out).not.toContain("topSecretVal987");
  });

  it("redacts OpenAI, Anthropic, Stripe, GitHub, Google, Slack, AWS, and askpeer tokens", () => {
    const samples = [
      ["OpenAI", `Key: ${joinParts("-", "sk", "proj", "AbCdEfGhIjKlMnOpQrStUvWxYz123456")}`],
      ["Anthropic", `Using ${joinParts("-", "sk", "ant", "api03", "9876543210abcdefABCDEF_xyz")} in test`],
      ["Stripe live", `stripe key ${joinParts("_", "sk", "live", "51NabcDEFghiJKLmnoPQRstu")}`],
      ["Stripe restricted", `restricted ${joinParts("_", "rk", "live", "99AAbbCCddEEffGGhhIIjj")}`],
      ["GitHub PAT classic", `token ${joinParts("_", "ghp", "1234567890abcdefghijklmnopqrstuvwxyz")}`],
      ["GitHub OAuth", joinParts("_", "gho", "abcdefghijklmnopqrstuvwxyz123456")],
      ["GitHub user-to-server", joinParts("_", "ghu", "abcdefghijklmnopqrstuvwxyz123456")],
      ["GitHub server-to-server", joinParts("_", "ghs", "abcdefghijklmnopqrstuvwxyz123456")],
      ["GitHub refresh", joinParts("_", "ghr", "abcdefghijklmnopqrstuvwxyz123456")],
      [
        "GitHub fine-grained PAT",
        joinParts("_", "github", "pat", "11ABCDEFG0123456789", "abcdefghijklmnopqrstuvwxyz"),
      ],
      ["Google API key", joinParts("", "AI", "zaSyA1234567890abcdefghijklmnopqrstuvw")],
      [
        "Slack bot token",
        joinParts("-", "xoxb", "123456789012", "123456789012", "abcdefGHIJKLmnopQRSTuvwx"),
      ],
      [
        "Slack user token",
        joinParts("-", "xoxp", "9988776655", "1122334455", "aabbccddeeff00112233"),
      ],
      [
        "AWS access key",
        `${joinParts("", "AKIA", "IOSFODNN7EXAMPLE")} and ${joinParts("", "ASIA", "IOSFODNN7EXAMPLE")}`,
      ],
      [
        "AWS secret key",
        `aws_secret_access_key = "${joinParts("", "wJalrXUtnFEMI/K7MDENG/", "bPxRfiCYEXAMPLEKEY")}"`,
      ],
      ["askpeer token", joinParts("_", "ap", "9xL2mQv8Kz4nRw7Yt1Bc6Df3Gh5Jk0M")],
    ] as const;

    for (const [label, sample] of samples) {
      const scrubbed = redactText(sample);
      expect(scrubbed, `Expected ${label} secret to be redacted`).toContain("[REDACTED]");
    }
  });

  it("redacts Bearer tokens, JWTs, PEM private keys, and credentialed URLs", () => {
    const jwtHeader = joinParts("", "eyJ", "hbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9");
    const jwtPayload = joinParts("", "eyJ", "zdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4ifQ");
    const jwtSig = "SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c";
    const jwt = joinParts(".", jwtHeader, jwtPayload, jwtSig);

    const pem = [
      joinParts(" ", "-----BEGIN", "OPENSSH", "PRIVATE", "KEY-----"),
      "b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtzc2gtZW",
      "QyNTUxOQAAACB8x9k3p1vL5qR9nW4cK7tY2mJ0sD6gF8aE1zX3vB5nM7Q==",
      joinParts(" ", "-----END", "OPENSSH", "PRIVATE", "KEY-----"),
    ].join("\n");

    const input = [
      `Authorization: Bearer my-super-secret-session-token-999`,
      `Session JWT: ${jwt}`,
      `Postgres: postgres://neondb_owner:npg_SecretPass123@ep-cool-frog.us-east-1.aws.neon.tech/neondb`,
      `HTTPS basic: https://deploy_user:deploy_pass_xyz@internal.example.com/git`,
      `Redis: redis://:myRedisSecret999@cache.internal:6379/0`,
      pem,
    ].join("\n");

    const scrubbed = redactText(input);
    expect(scrubbed).toContain("Authorization: Bearer [REDACTED]");
    expect(scrubbed).not.toContain(jwtHeader);
    expect(scrubbed).toContain(
      "postgres://[REDACTED]@ep-cool-frog.us-east-1.aws.neon.tech/neondb",
    );
    expect(scrubbed).toContain("https://[REDACTED]@internal.example.com/git");
    expect(scrubbed).toContain("redis://[REDACTED]@cache.internal:6379/0");
    expect(scrubbed).not.toContain(joinParts(" ", "OPENSSH", "PRIVATE"));
    expect(scrubbed).not.toContain("npg_SecretPass123");
    expect(scrubbed).not.toContain("myRedisSecret999");
  });

  it("redacts high-entropy random tokens while preserving file paths, git SHAs, UUIDs, and code identifiers", () => {
    const highEntropy = "x9Kp2mQv8Lz4nRw7Yt1Bc6Df3Gh5Jk0MqW3z";
    const gitSha40 = "a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4";
    const gitShaShort = "8f4e2c1";
    const sessionUuid = "550e8400-e29b-41d4-a716-446655440000";
    const filePath = "packages/cli/src/harnesses/configureHarnesses.ts";
    const identifier = "verifyGitHubRepositoryCollaboratorAccess";
    const snakeIdentifier = "peer_snapshots_recent_commits_json";

    const payload = {
      secretNote: `Token was ${highEntropy} in header`,
      commit: gitSha40,
      shortCommit: gitShaShort,
      sessionId: sessionUuid,
      touched: [filePath],
      codeSummary: `Refactored ${identifier} and ${snakeIdentifier}`,
    };

    const scrubbed = redactDeep(payload);
    expect(scrubbed.secretNote).toBe("Token was [REDACTED] in header");
    expect(scrubbed.commit).toBe(gitSha40);
    expect(scrubbed.shortCommit).toBe(gitShaShort);
    expect(scrubbed.sessionId).toBe(sessionUuid);
    expect(scrubbed.touched).toEqual([filePath]);
    expect(scrubbed.codeSummary).toBe(
      `Refactored ${identifier} and ${snakeIdentifier}`,
    );
  });
});

it("retains CLI allowlisted environment values even when the value is nontrivial", () => {
  const keys = [
    "NODE_ENV", "PORT", "HOST", "HOSTNAME", "TZ", "LANG", "LC_ALL", "LOG_LEVEL",
    "CI", "DEBUG", "VERBOSE", "TERM", "COLORTERM", "SHELL", "EDITOR", "ASKPEER_BASE_URL",
    "NEXT_RUNTIME", "VERCEL_ENV", "VERCEL_REGION", "NEXT_PUBLIC_APP_NAME", "NEXT_PUBLIC_BASE_URL",
  ];
  for (const key of keys) {
    const assignment = key + ' = "sample setting"';
    expect(redactText(assignment), key).toBe(assignment);
  }
});

it("holds the entropy decision boundaries for synthetic symbol histograms", () => {
  // N distinct symbols, with D of them repeated once, have entropy
  // log2(N + D) - 2D/(N + D). Reordering keeps this entropy fixed.
  const symbols = "g0Hj1Kl2Mn3Pq4Rs5Tu6Vw7Xy8Za9BCDEF";
  for (let distinct = 18; distinct <= symbols.length; distinct++) {
    for (let doubles = 0; doubles <= distinct; doubles++) {
      const sequence = symbols.slice(0, distinct) + symbols.slice(0, doubles);
      if (sequence.length < 32) continue;
      const entropy = Math.log2(sequence.length) - 2 * doubles / sequence.length;
      const grouped = [...sequence].sort().join("");
      for (const [fixture, threshold] of [[sequence, 4.25], [grouped, 4.45]] as const) {
        expect(redactText(fixture), JSON.stringify({ distinct, doubles, threshold }))
          .toBe(entropy >= threshold ? "[REDACTED]" : fixture);
      }
    }
  }
});

it("covers the input length, class, transition and hex boundaries with synthetic alphabets", () => {
  const alphabet = "gHjKlMnPqRsTuVwXyZaBCDEF";
  const mixed = alphabet.slice(0, 8) + "0" + alphabet.slice(8, 19) + "1234";
  expect(mixed).toHaveLength(24);
  expect(redactText(mixed)).toBe("[REDACTED]");
  expect(redactText(mixed.slice(1))).toBe(mixed.slice(1));

  const grouped = alphabet.slice(0, 8) + "01234" + alphabet.slice(8, 19);
  expect(redactText(grouped)).toBe(grouped);
  const twoClasses = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  expect(redactText(twoClasses)).toBe(twoClasses);

  const hexAlphabet = "0123456789abcdef".repeat(3);
  expect(redactText(hexAlphabet)).toBe("[REDACTED]");
  expect(redactText(hexAlphabet.slice(1))).toBe(hexAlphabet.slice(1));
});

it("treats AUTH assignments as sensitive even with a trivial fixture value", () => {
  expect(redactText("APP_AUTH = true")).toBe("APP_AUTH = [REDACTED]");
});

it("uses the hexadecimal entropy cutoff for long synthetic hex strings", () => {
  const alphabet = "0123456789abcdef";
  for (let distinct = 10; distinct <= 16; distinct++) {
    const digits = alphabet.slice(0, distinct);
    for (let extra = 0; extra <= distinct; extra++) {
      const fixture = digits.repeat(5) + digits.slice(0, extra);
      const n = fixture.length;
      const entropy = Math.log2(n) -
        (extra * 6 * Math.log2(6) + (distinct - extra) * 5 * Math.log2(5)) / n;
      expect(redactText(fixture)).toBe(entropy >= 3.5 ? "[REDACTED]" : fixture);
    }
  }
});

it("scales near linearly on bounded plain-text identifiers", () => {
  const median = (size: number) => {
    const text = "documentIdentifier".repeat(size);
    const samples: number[] = [];
    for (let sample = 0; sample < 7; sample++) {
      const start = performance.now();
      for (let run = 0; run < 4; run++) redactText(text);
      samples.push(performance.now() - start);
    }
    return samples.sort((a, b) => a - b)[3]!;
  };
  median(32);
  const small = median(64);
  expect(median(512)).toBeLessThan(Math.max(4, small * 24));
});
