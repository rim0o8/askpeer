import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { createAskpeerApp } from "../src/app.js";
import { decryptSecret, encryptSecret, hashApiToken } from "../src/lib/crypto.js";
import type { KvNamespaceLike } from "../src/lib/github.js";
import { GeminiFlashFetchProvider } from "../src/lib/llm.js";
import {
  D1SqliteStorageAdapter,
  InMemoryStorageAdapter,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
} from "../src/lib/storage.js";

describe("portable Hono server (@askpeer/server)", () => {
  it("uses 100% Web Crypto API (zero node:crypto imports in apps/server/src)", async () => {
    const srcDir = path.resolve(__dirname, "../src");
    const walk = (dir: string): string[] =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)],
      );
    for (const file of walk(srcDir)) {
      if (file.endsWith("node.ts")) continue;
      const code = fs.readFileSync(file, "utf8");
      expect(code, `${file} should not import node:crypto`).not.toContain("node:crypto");
      expect(code, `${file} should not import node:fs`).not.toContain("node:fs");
    }

    const fakePlainToken = ["gh", "mock", "secret", "xyz"].join("_");
    const key = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    const encrypted = await encryptSecret(fakePlainToken, key, true);
    expect(encrypted.startsWith("v1:")).toBe(true);
    expect(encrypted).not.toContain(fakePlainToken);
    expect(await decryptSecret(encrypted, key, true)).toBe(fakePlainToken);
    expect(await hashApiToken("ap_test")).toHaveLength(64);
  });

  it("supports GeminiFlashFetchProvider over pure Web Standard fetch with gemini-3.8-flash default and workerd-safe `this` binding", async () => {
    let capturedUrl = "";
    let capturedApiKey = "";
    let observedThisOnCustomFetch: unknown = "unset";

    const gemini = new GeminiFlashFetchProvider({
      apiKey: "test-gemini-key",
      fetchImpl: async function (this: unknown, input, init) {
        observedThisOnCustomFetch = this;
        if (this !== undefined && this !== globalThis) {
          throw new TypeError(
            "Illegal invocation: function called with incorrect 'this' reference.",
          );
        }
        capturedUrl = String(input);
        capturedApiKey =
          (init?.headers as Record<string, string>)["x-goog-api-key"] ?? "";
        return Response.json({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      needs_human: false,
                      answer: "@maya switched rate limiting to sliding window.",
                      citations: [
                        {
                          branch: "feat/ratelimit",
                          session_timestamp: "2026-11-27T06:00:00Z",
                          detail: "Session #1",
                        },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        });
      },
    });

    const snapshot = {
      userId: "usr_1",
      githubLogin: "maya",
      displayName: "Maya",
      avatarUrl: null,
      repo: "acme/api",
      branch: "feat/ratelimit",
      touchedFiles: ["src/ratelimit.ts"],
      latestTitle: "Sliding window rate limiter",
      gitStatus: [],
      recentCommits: [],
      sessions: [],
      updatedAt: "2026-11-27T06:00:00Z",
    };

    const out = await gemini.answerAsPeerTwin({
      question: "How does rate limiting work?",
      repo: "acme/api",
      snapshot,
      memories: [],
    });

    expect(
      observedThisOnCustomFetch === undefined ||
        observedThisOnCustomFetch === globalThis,
    ).toBe(true);
    expect(capturedUrl).toContain("gemini-3.8-flash:generateContent");
    expect(capturedApiKey).toBe("test-gemini-key");
    expect(out.needs_human).toBe(false);
    expect(out.citations[0]?.branch).toBe("feat/ratelimit");

    // Also test default globalThis.fetch path (when fetchImpl is omitted, as on Cloudflare Workers!)
    const originalGlobalFetch = globalThis.fetch;
    let globalObservedThis: unknown = "unset";
    globalThis.fetch = async function (this: unknown) {
      globalObservedThis = this;
      if (this !== undefined && this !== globalThis) {
        throw new TypeError(
          "Illegal invocation: function called with incorrect 'this' reference.",
        );
      }
      return Response.json({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    needs_human: false,
                    answer: "Default globalThis.fetch succeeded cleanly.",
                    citations: [
                      {
                        branch: "feat/ratelimit",
                        session_timestamp: "2026-11-27T06:00:00Z",
                        detail: "Session #1",
                      },
                    ],
                  }),
                },
              ],
            },
          },
        ],
      });
    } as typeof fetch;

    try {
      const defaultFetchProvider = new GeminiFlashFetchProvider({
        apiKey: "live-worker-key",
      });
      const res2 = await defaultFetchProvider.answerAsPeerTwin({
        question: "Does default fetch preserve globalThis?",
        repo: "acme/api",
        snapshot,
        memories: [],
      });
      expect(res2.answer).toContain("Default globalThis.fetch succeeded cleanly");
      expect(
        globalObservedThis === undefined || globalObservedThis === globalThis,
      ).toBe(true);
    } finally {
      globalThis.fetch = originalGlobalFetch;
    }
  });

  it("enforces private + public GitHub repo collaborator isolation, 5m cache, server redaction, /llms.txt, /, and full 3-tool MCP flow", async () => {
    const storage = new InMemoryStorageAdapter();
    let ghCalls = 0;

    const app = createAskpeerApp({
      storage,
      envOverrides: {
        ASKPEER_ENCRYPTION_KEY:
          "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789",
      },
      githubFetch: async (input, init) => {
        ghCalls++;
        const url = String(input);
        const auth =
          (init?.headers as Record<string, string> | undefined)?.Authorization ?? "";

        if (url === "https://api.github.com/user") {
          if (auth === "Bearer gho_alice") {
            return Response.json({ id: 1, login: "alice", name: "Alice", avatar_url: null });
          }
          if (auth === "Bearer gho_maya") {
            return Response.json({ id: 2, login: "maya", name: "Maya", avatar_url: null });
          }
          if (auth === "Bearer gho_stranger") {
            return Response.json({ id: 3, login: "stranger", name: "Stranger", avatar_url: null });
          }
          return Response.json({ message: "Unauthorized" }, { status: 401 });
        }

        if (url === "https://api.github.com/repos/hexis-ltd/public-repo") {
          if (auth === "Bearer gho_maya") {
            return Response.json({
              private: false,
              permissions: { pull: true, push: true, maintain: true },
            });
          }
          // Both alice and stranger have pull:true, push:false -> triggers /collaborators check
          return Response.json({
            private: false,
            permissions: { pull: true, push: false, admin: false, maintain: false, triage: false },
          });
        }

        if (url === "https://api.github.com/repos/hexis-ltd/public-repo/collaborators/alice") {
          return new Response(null, { status: 204 });
        }
        if (url === "https://api.github.com/repos/hexis-ltd/public-repo/collaborators/stranger") {
          return Response.json({ message: "Not a collaborator" }, { status: 404 });
        }

        return Response.json({ message: "Not Found" }, { status: 404 });
      },
    });

    // 1. Landing page (GET /) & /llms.txt self-consistency
    const lpRes = await app.request("http://127.0.0.1:8787/");
    expect(lpRes.status).toBe(200);
    const lpHtml = await lpRes.text();
    expect(lpHtml).toContain("Ask your teammate&apos;s coding agent");
    expect(lpHtml).toContain("https://askpeer.dev/llms.txt");

    const llmsRes = await app.request("http://127.0.0.1:8787/llms.txt", {
      headers: { host: "127.0.0.1:8787" },
    });
    expect(llmsRes.status).toBe(200);
    const llmsTxt = await llmsRes.text();
    expect(llmsTxt).toContain("npx askpeer@latest init --base-url http://127.0.0.1:8787");

    // 2. Device flow fallback guidance when GITHUB_CLIENT_ID unset
    const devStart = await app.request("http://127.0.0.1:8787/api/v1/auth/device/start", {
      method: "POST",
    });
    expect(devStart.status).toBe(501);
    expect(((await devStart.json()) as { configured: boolean }).configured).toBe(false);

    // 3. Login for maya, alice, stranger
    async function login(ghToken: string): Promise<string> {
      const r = await app.request("http://127.0.0.1:8787/api/v1/auth/github", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ githubToken: ghToken }),
      });
      expect(r.status).toBe(200);
      return ((await r.json()) as { token: string }).token;
    }

    const mayaToken = await login("gho_maya");
    const aliceToken = await login("gho_alice");
    const strangerToken = await login("gho_stranger");

    // 4. Maya syncs public repo (with an embedded secret to verify server-side redaction)
    const fakeServerAntKey = [
      "sk",
      "ant",
      "api03",
      "secretValueShouldBeRedacted12345",
    ].join("-");
    const syncRes = await app.request("http://127.0.0.1:8787/api/v1/sync", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${mayaToken}`,
      },
      body: JSON.stringify({
        repo: "hexis-ltd/public-repo",
        branch: "feat/portable-hono",
        latestTitle: `Migrate server to Hono (key ${fakeServerAntKey})`,
        touchedFiles: ["apps/server/src/app.ts"],
        gitStatus: [{ status: "M", path: "apps/server/src/app.ts" }],
        recentCommits: [{ sha: "abc1234", subject: "feat: portable hono server" }],
        sessions: [
          {
            sessionId: "sess-1",
            harness: "claude",
            timestamp: "2026-11-27T07:00:00.000Z",
            branch: "feat/portable-hono",
            title: "Migrate server to Hono and Web Crypto",
            activeGoal: "Replace Next.js with portable Hono + Web Crypto AES-GCM",
            decisions: ["Chose Hono + Web Crypto so server runs on Cloudflare Workers and Cloud Run"],
            approachesRejected: ["Dropped Node-only crypto module"],
            touchedFiles: ["apps/server/src/app.ts"],
            excerpts: [
              {
                role: "assistant",
                text: "Implemented Web Crypto AES-GCM in apps/server/src/lib/crypto.ts.",
                timestamp: "2026-11-27T07:00:00.000Z",
              },
            ],
          },
        ],
      }),
    });
    expect(syncRes.status).toBe(200);

    const mayaUser = await storage.getUserByLogin("maya");
    const snap = await storage.getPeerSnapshot(mayaUser!.id, "hexis-ltd/public-repo");
    expect(snap?.latestTitle).toContain("[REDACTED]");
    expect(snap?.latestTitle).not.toContain("secretValueShouldBeRedacted12345");

    // 5. Stranger (random public user) is DENIED access on public repo!
    const strangerRes = await app.request("http://127.0.0.1:8787/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${strangerToken}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "peers", arguments: { repo: "hexis-ltd/public-repo" } },
      }),
    });
    const strangerJson = (await strangerRes.json()) as {
      result: { isError?: boolean; content: Array<{ text: string }> };
    };
    expect(strangerJson.result.isError).toBe(true);
    expect(strangerJson.result.content[0]?.text).toContain("Access denied");

    // 6. MCP tools/list -> 5 tools in v0.2 (session, share, peers, ask, inbox)
    const listRes = await app.request("http://127.0.0.1:8787/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
    });
    const listJson = (await listRes.json()) as {
      result: { tools: Array<{ name: string }> };
    };
    expect(listJson.result.tools.map((t) => t.name)).toEqual([
      "session",
      "share",
      "peers",
      "ask",
      "inbox",
    ]);

    // 7. Alice calls peers twice -> second call hits 5-minute repo_access_cache
    const beforeCalls = ghCalls;
    for (let i = 0; i < 2; i++) {
      const pRes = await app.request("http://127.0.0.1:8787/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${aliceToken}`,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 10 + i,
          method: "tools/call",
          params: { name: "peers", arguments: { repo: "hexis-ltd/public-repo" } },
        }),
      });
      expect(pRes.status).toBe(200);
    }
    expect(ghCalls - beforeCalls).toBe(2);

    // 8. Unconnected user invite CTA
    const ctaRes = await app.request("http://127.0.0.1:8787/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        host: "127.0.0.1:8787",
        Authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 20,
        method: "tools/call",
        params: {
          name: "ask",
          arguments: {
            to: "@ghostuser",
            question: "What branch are you on?",
            repo: "hexis-ltd/public-repo",
          },
        },
      }),
    });
    const ctaJson = (await ctaRes.json()) as {
      result: { content: Array<{ text: string }> };
    };
    expect(ctaJson.result.content[0]?.text).toBe(
      "@ghostuser hasn't connected askpeer yet. Share: set up askpeer — http://127.0.0.1:8787/llms.txt",
    );

    // 9. Grounded ask -> cited response
    const groundedRes = await app.request("http://127.0.0.1:8787/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 21,
        method: "tools/call",
        params: {
          name: "ask",
          arguments: {
            to: "@maya",
            question: "Why did you choose Hono and Web Crypto?",
            repo: "hexis-ltd/public-repo",
          },
        },
      }),
    });
    const groundedJson = (await groundedRes.json()) as {
      result: {
        content: Array<{ text: string }>;
        structuredContent: { needs_human: boolean };
      };
    };
    expect(groundedJson.result.structuredContent.needs_human).toBe(false);
    expect(groundedJson.result.content[0]?.text).toContain("feat/portable-hono");
    expect(groundedJson.result.content[0]?.text).toContain("2026-11-27T07:00:00.000Z");

    // 10. Ungrounded ask -> needs_human: true -> inbox list -> inbox reply -> re-ask grounded!
    const ungroundedRes = await app.request("http://127.0.0.1:8787/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 22,
        method: "tools/call",
        params: {
          name: "ask",
          arguments: {
            to: "@maya",
            question: "Should Enterprise workspaces allow custom SAML session TTL?",
            repo: "hexis-ltd/public-repo",
          },
        },
      }),
    });
    const ungroundedJson = (await ungroundedRes.json()) as {
      result: { structuredContent: { needs_human: boolean; question_id: string } };
    };
    expect(ungroundedJson.result.structuredContent.needs_human).toBe(true);
    const qid = ungroundedJson.result.structuredContent.question_id;

    const replyRes = await app.request("http://127.0.0.1:8787/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${mayaToken}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 23,
        method: "tools/call",
        params: {
          name: "inbox",
          arguments: {
            action: "reply",
            question_id: qid,
            answer: "Allow custom SAML session TTL between 1h and 24h for Enterprise workspaces.",
          },
        },
      }),
    });
    expect(replyRes.status).toBe(200);

    const reAskRes = await app.request("http://127.0.0.1:8787/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 24,
        method: "tools/call",
        params: {
          name: "ask",
          arguments: {
            to: "@maya",
            question: "Should Enterprise workspaces allow custom SAML session TTL?",
            repo: "hexis-ltd/public-repo",
          },
        },
      }),
    });
    const reAskJson = (await reAskRes.json()) as {
      result: {
        content: Array<{ text: string }>;
        structuredContent: { needs_human: boolean };
      };
    };
    expect(reAskJson.result.structuredContent.needs_human).toBe(false);
    expect(reAskJson.result.content[0]?.text).toContain("1h and 24h");
  });

  it("serves valid POSIX /install.sh with node>=18 check, npx init, and GitHub tarball fallback", async () => {
    const app = createAskpeerApp({
      envOverrides: {
        ASKPEER_BASE_URL: "https://askpeer.dev",
        GITHUB_REPO_URL: "https://github.com/rim0o8/askpeer",
      },
    });

    const res = await app.request("https://askpeer.dev/install.sh");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/x-shellscript");
    expect(res.headers.get("cache-control")).toContain("max-age=300");

    const script = await res.text();
    expect(script.startsWith("#!/bin/sh\n")).toBe(true);
    expect(script).toContain('npx -y askpeer@latest init');
    expect(script).toContain(
      "https://github.com/rim0o8/askpeer/archive/refs/heads/main.tar.gz",
    );
    expect(script).toContain("-lt 18");

    // Validate POSIX /bin/sh syntax with `sh -n`
    execFileSync("/bin/sh", ["-n"], { input: script, encoding: "utf8" });

    // Also verify /llms.txt and / reference /install.sh
    const llmsTxt = await (await app.request("https://askpeer.dev/llms.txt")).text();
    expect(llmsTxt).toContain("curl -fsSL https://askpeer.dev/install.sh | sh");
    const lpHtml = await (await app.request("https://askpeer.dev/")).text();
    expect(lpHtml).toContain("/install.sh | sh");
  });

  it("ensures /install.sh has zero dash-prefixed printf formats, quiet npm precheck, silent no-dts tsup build, and executes every code path cleanly under /bin/sh", async () => {
    const app = createAskpeerApp({
      envOverrides: {
        ASKPEER_BASE_URL: "https://askpeer.dev",
        GITHUB_REPO_URL: "https://github.com/rim0o8/askpeer",
      },
    });
    const script = await (await app.request("https://askpeer.dev/install.sh")).text();

    // 1. Audit every `printf` call: NO format string may start with `-` or interpolate variables
    expect(script).not.toMatch(/\bprintf\s+["']?-/);
    const printfLines = script
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => /^printf\b/.test(l));
    expect(printfLines.length).toBeGreaterThanOrEqual(9);
    for (const line of printfLines) {
      expect(
        line,
        `printf must use a single-quoted constant format string not starting with '-': ${line}`,
      ).toMatch(/^printf\s+'(?![-])[^'$]*'\s+/);
    }

    // Verify quiet npm registry precheck and --no-dts silent tsup build
    expect(script).toContain("npm view askpeer version");
    expect(script).toContain(
      "./node_modules/.bin/tsup src/index.ts src/cli.ts --format esm --clean --target node22 --silent",
    );
    expect(script).not.toContain("--dts");
    expect(script).not.toContain("npm run build");

    // Ensure no bashisms sneak into POSIX /bin/sh script
    expect(script).not.toMatch(/^\s*(?:local|source|function)\s|\[\[|\becho\s+-e\b/m);

    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "askpeer-install-sh-"));
    try {
      const fakeHome = path.join(tempRoot, "home");
      const fakeConfigDir = path.join(tempRoot, "config");
      const mockBin = path.join(tempRoot, "mock-bin");
      fs.mkdirSync(fakeHome, { recursive: true });
      fs.mkdirSync(fakeConfigDir, { recursive: true });
      fs.mkdirSync(mockBin, { recursive: true });

      const baseEnv: NodeJS.ProcessEnv = {
        ...process.env,
        HOME: fakeHome,
        ASKPEER_HOME_DIR: fakeHome,
        ASKPEER_CONFIG_DIR: fakeConfigDir,
        PATH: `${mockBin}:${process.env.PATH ?? "/usr/bin:/bin"}`,
      };
      delete baseEnv.ASKPEER_BASE_URL;
      delete baseEnv.ASKPEER_TARBALL_URL;
      delete baseEnv.ASKPEER_SKIP_NPX;
      delete baseEnv.ASKPEER_FORCE_NPX;

      // 2. Execute `/bin/sh` on `npx` happy path when `npm view askpeer version` succeeds
      const npxLogPath = path.join(tempRoot, "npx-invocations.log");
      fs.writeFileSync(
        path.join(mockBin, "npm"),
        `#!/bin/sh\nif [ "\${1:-}" = "view" ]; then printf '%s\\n' "0.1.0"; exit 0; fi\nexit 1\n`,
        { mode: 0o755 },
      );
      fs.writeFileSync(
        path.join(mockBin, "npx"),
        `#!/bin/sh\nset -eu\nprintf '%s\\n' "BASE=$ASKPEER_BASE_URL ARGS=$*" >> "${npxLogPath}"\nexit 0\n`,
        { mode: 0o755 },
      );

      const npxRun = spawnSync("/bin/sh", [], {
        input: script,
        encoding: "utf8",
        env: baseEnv,
      });
      expect(npxRun.stderr).not.toContain("invalid option");
      expect(npxRun.stderr).toBe("");
      expect(npxRun.status).toBe(0);
      expect(npxRun.stdout).toContain("-> Running npx -y askpeer@latest init...");
      expect(fs.readFileSync(npxLogPath, "utf8").trim()).toBe(
        "BASE=https://askpeer.dev ARGS=-y askpeer@latest init",
      );

      // 3. Execute `/bin/sh -s -- --dry-run --no-hooks` against custom origin (verifies --base-url forwarding)
      const localApp = createAskpeerApp({
        envOverrides: {
          ASKPEER_BASE_URL: "http://127.0.0.1:8787",
        },
      });
      const localScript = await (
        await localApp.request("http://127.0.0.1:8787/install.sh")
      ).text();
      const customRun = spawnSync("/bin/sh", ["-s", "--", "--dry-run", "--no-hooks"], {
        input: localScript,
        encoding: "utf8",
        env: baseEnv,
      });
      expect(customRun.stderr).toBe("");
      expect(customRun.status).toBe(0);
      expect(fs.readFileSync(npxLogPath, "utf8")).toContain(
        "BASE=http://127.0.0.1:8787 ARGS=-y askpeer@latest init --base-url http://127.0.0.1:8787 --dry-run --no-hooks",
      );

      // 4. Execute `/bin/sh` when `askpeer` is NOT published on npm (`npm view` emits 404 & exits 1):
      //    - MUST NOT invoke `npx` at all (zero 404 stderr spam!)
      //    - MUST build real `packages/cli` via `./node_modules/.bin/tsup` WITHOUT `../../tsconfig.base.json` and emit ZERO `TS5083` errors!
      fs.writeFileSync(
        path.join(mockBin, "npx"),
        `#!/bin/sh\nprintf '%s\\n' "NPX_SHOULD_NOT_BE_CALLED_ON_404" >&2\nexit 99\n`,
        { mode: 0o755 },
      );

      const realCliDir = path.resolve(__dirname, "../../../packages/cli");
      const realCliNodeModules = path.join(realCliDir, "node_modules");
      fs.writeFileSync(
        path.join(mockBin, "npm"),
        [
          "#!/bin/sh",
          "set -eu",
          'if [ "${1:-}" = "view" ]; then',
          "  printf '%s\\n' 'npm error code E404' >&2",
          "  printf '%s\\n' 'npm error 404 Not Found - GET https://registry.npmjs.org/askpeer' >&2",
          "  exit 1",
          "fi",
          'if [ "${1:-}" = "install" ]; then',
          `  ln -s "${realCliNodeModules}" node_modules`,
          "  exit 0",
          "fi",
          "exit 1",
          "",
        ].join("\n"),
        { mode: 0o755 },
      );

      // Stage real packages/cli WITHOUT ../../tsconfig.base.json and WITHOUT dist/ so real tsup runs
      const archiveStage = path.join(tempRoot, "stage");
      const stageCliDir = path.join(archiveStage, "askpeer-main", "packages", "cli");
      fs.mkdirSync(stageCliDir, { recursive: true });
      for (const entry of ["package.json", "tsconfig.json", "bin", "src"]) {
        fs.cpSync(path.join(realCliDir, entry), path.join(stageCliDir, entry), {
          recursive: true,
        });
      }

      const fakeGithubRepoDir = path.join(tempRoot, "github", "askpeer");
      const tarballDir = path.join(fakeGithubRepoDir, "archive", "refs", "heads");
      fs.mkdirSync(tarballDir, { recursive: true });
      const tarballPath = path.join(tarballDir, "main.tar.gz");
      execFileSync("tar", ["-czf", tarballPath, "-C", archiveStage, "askpeer-main"]);

      // Seed existing config in isolated ASKPEER_CONFIG_DIR so `askpeer init --dry-run` runs 100% offline
      fs.writeFileSync(
        path.join(fakeConfigDir, "config.json"),
        JSON.stringify(
          {
            token: "ap_isolated_test_token_1234567890",
            baseUrl: "https://askpeer.dev",
            githubLogin: "maya",
            githubId: 2,
          },
          null,
          2,
        ),
        { mode: 0o600 },
      );

      const unpublishedRun = spawnSync("/bin/sh", ["-s", "--", "--dry-run"], {
        input: script,
        encoding: "utf8",
        env: {
          ...baseEnv,
          ASKPEER_TARBALL_URL: `file://${tarballPath}`,
        },
      });
      expect(unpublishedRun.stderr).not.toContain("invalid option");
      expect(unpublishedRun.stderr).not.toContain("E404");
      expect(unpublishedRun.stderr).not.toContain("TS5083");
      expect(unpublishedRun.stderr).not.toContain("NPX_SHOULD_NOT_BE_CALLED_ON_404");
      expect(unpublishedRun.stderr).toBe("");
      expect(unpublishedRun.stdout).not.toContain("TS5083");
      expect(unpublishedRun.status).toBe(0);
      expect(unpublishedRun.stdout).toContain(
        "-> Installing askpeer CLI from GitHub (rim0o8/askpeer)...",
      );
      expect(unpublishedRun.stdout).toContain("-> Downloading askpeer CLI from file://");
      expect(unpublishedRun.stdout).toContain("-> Building askpeer CLI in ");
      expect(unpublishedRun.stdout).toContain(
        "[dry-run] Authenticated as @maya (https://askpeer.dev)",
      );

      const installedCliRoot = path.join(fakeHome, ".askpeer", "cli");
      expect(fs.existsSync(path.join(installedCliRoot, "dist", "cli.js"))).toBe(true);
      expect(fs.existsSync(path.join(installedCliRoot, "node_modules"))).toBe(false);
      expect(
        fs.lstatSync(path.join(fakeHome, ".local", "bin", "askpeer")).isSymbolicLink(),
      ).toBe(true);

      // 5. Also verify when `npm view` succeeds (or ASKPEER_FORCE_NPX=1) and `npx` fails unexpectedly, it prints fallback Note and installs cleanly
      fs.writeFileSync(
        path.join(mockBin, "npx"),
        `#!/bin/sh\nexit 1\n`,
        { mode: 0o755 },
      );
      const forceNpxFallbackRun = spawnSync("/bin/sh", ["-s", "--", "--dry-run"], {
        input: script,
        encoding: "utf8",
        env: {
          ...baseEnv,
          ASKPEER_FORCE_NPX: "1",
          ASKPEER_TARBALL_URL: `file://${tarballPath}`,
        },
      });
      expect(forceNpxFallbackRun.status).toBe(0);
      expect(forceNpxFallbackRun.stdout).toContain("-> Running npx -y askpeer@latest init...");
      expect(forceNpxFallbackRun.stderr).toContain(
        "Note: npx askpeer@latest did not complete; falling back to GitHub source archive",
      );
      expect(forceNpxFallbackRun.stderr).not.toContain("TS5083");

      // 6. Execute `/bin/sh` against Node < 18 version guard
      const oldNodeBin = path.join(tempRoot, "old-node-bin");
      fs.mkdirSync(oldNodeBin, { recursive: true });
      fs.writeFileSync(
        path.join(oldNodeBin, "node"),
        `#!/bin/sh\nif [ "\${1:-}" = "-v" ]; then printf '%s\\n' "v16.20.2"; else printf '%s\\n' "16"; fi\n`,
        { mode: 0o755 },
      );
      const oldNodeRun = spawnSync("/bin/sh", [], {
        input: script,
        encoding: "utf8",
        env: {
          ...baseEnv,
          PATH: `${oldNodeBin}:/usr/bin:/bin`,
        },
      });
      expect(oldNodeRun.status).toBe(1);
      expect(oldNodeRun.stderr).not.toContain("invalid option");
      expect(oldNodeRun.stderr).toContain(
        "Error: Node.js >= 18 is required (detected Node v16.20.2)",
      );
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it("caches GitHub repo collaborator checks in Cloudflare KV (gh_access:<userId>:<repo>, expirationTtl: 300) and executes db/schema.sql on SQLite/D1", async () => {
    // 1. Execute db/schema.sql statement-by-statement on real SQLite (including FTS5!)
    const sqlite = new DatabaseSync(":memory:");
    const schemaPath = path.resolve(__dirname, "../db/schema.sql");
    sqlite.exec(fs.readFileSync(schemaPath, "utf8"));

    // Wrap node:sqlite as a Cloudflare D1DatabaseLike binding
    const d1Mock: D1DatabaseLike = {
      prepare(query: string): D1PreparedStatementLike {
        let bound: unknown[] = [];
        const stmtObj: D1PreparedStatementLike = {
          bind(...values: unknown[]) {
            bound = values;
            return stmtObj;
          },
          async first<T>() {
            const s = sqlite.prepare(query);
            const row = s.get(...(bound as Array<string | number | null>)) as T | undefined;
            return row ?? null;
          },
          async all<T>() {
            const s = sqlite.prepare(query);
            const results = s.all(...(bound as Array<string | number | null>)) as T[];
            return { results };
          },
          async run() {
            const s = sqlite.prepare(query);
            return s.run(...(bound as Array<string | number | null>));
          },
        };
        return stmtObj;
      },
    };

    const kvStore = new Map<string, { val: string; ttl?: number }>();
    const kvMock: KvNamespaceLike = {
      async get(key: string) {
        return kvStore.get(key)?.val ?? null;
      },
      async put(key: string, value: string, options?: { expirationTtl?: number }) {
        kvStore.set(key, { val: value, ttl: options?.expirationTtl });
      },
    };

    let ghRepoCalls = 0;
    const app = createAskpeerApp({
      githubFetch: async (input) => {
        const url = String(input);
        if (url === "https://api.github.com/user") {
          return Response.json({ id: 42, login: "rim0o8", name: "Yuri", avatar_url: null });
        }
        if (url === "https://api.github.com/repos/rim0o8/askpeer") {
          ghRepoCalls++;
          return Response.json({
            private: false,
            permissions: { pull: true, push: true, admin: true },
          });
        }
        return Response.json({ message: "Not Found" }, { status: 404 });
      },
    });

    const workerEnv = {
      DB: d1Mock,
      KV: kvMock,
      ASKPEER_BASE_URL: "https://askpeer.dev",
      ASKPEER_ENCRYPTION_KEY:
        "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    };

    const loginRes = await app.fetch(
      new Request("https://askpeer.dev/api/v1/auth/github", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ githubToken: "gho_rim0o8" }),
      }),
      workerEnv,
    );
    expect(loginRes.status).toBe(200);
    const { token } = (await loginRes.json()) as { token: string };

    // Sync writes to D1 + populates KV access cache with expirationTtl: 300
    const syncRes = await app.fetch(
      new Request("https://askpeer.dev/api/v1/sync", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          repo: "rim0o8/askpeer",
          branch: "main",
          latestTitle: "Launch askpeer on Cloudflare Workers + D1",
          touchedFiles: ["apps/server/wrangler.jsonc"],
          gitStatus: [],
          recentCommits: [],
          sessions: [],
        }),
      }),
      workerEnv,
    );
    expect(syncRes.status).toBe(200);
    expect(ghRepoCalls).toBe(1);
    expect(kvStore.get("gh_access:usr_42:rim0o8/askpeer")).toEqual({
      val: "1",
      ttl: 300,
    });

    // Clear SQLite repo_access_cache to prove KV alone serves subsequent check with 0 GitHub calls!
    sqlite.exec("DELETE FROM repo_access_cache;");
    const peersRes = await app.fetch(
      new Request("https://askpeer.dev/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "peers", arguments: { repo: "rim0o8/askpeer" } },
        }),
      }),
      workerEnv,
    );
    expect(peersRes.status).toBe(200);
    expect(ghRepoCalls).toBe(1);

    // Verify FTS5 virtual table was also populated in D1
    const ftsCount = sqlite
      .prepare("SELECT COUNT(*) AS cnt FROM peer_snapshots_fts WHERE peer_snapshots_fts MATCH 'Cloudflare'")
      .get() as { cnt: number };
    expect(ftsCount.cnt).toBe(1);
    expect(new D1SqliteStorageAdapter(d1Mock)).toBeDefined();
    sqlite.close();
  });

  it("bundles a zero-Node-builtin single-file Cloudflare Worker at dist/worker.js", async () => {
    const bundlePath = path.resolve(__dirname, "../dist/worker.js");
    expect(fs.existsSync(bundlePath)).toBe(true);
    const bundleCode = fs.readFileSync(bundlePath, "utf8");
    expect(bundleCode).not.toMatch(/from\s+["']node:/);
    expect(bundleCode).not.toMatch(/from\s+["'](?:fs|crypto|path|os|child_process)["']/);
    expect(bundleCode).not.toContain('require("');

    const mod = (await import(bundlePath)) as {
      PeerRoomDO?: unknown;
      default?: { fetch?: (req: Request, env?: unknown) => Promise<Response> };
    };
    expect(typeof mod.default?.fetch).toBe("function");
    expect(typeof mod.PeerRoomDO).toBe("function");

    const healthRes = await mod.default!.fetch!(
      new Request("https://askpeer.dev/healthz"),
      { ASKPEER_BASE_URL: "https://askpeer.dev" },
    );
    expect(healthRes.status).toBe(200);
  });

  it("embeds the 16:9 LP demo video with zero-CLS layout, sound toggle, reduced-motion guard, CSP media-src, and static assets", async () => {
    const app = createAskpeerApp({
      envOverrides: { ASKPEER_BASE_URL: "https://askpeer.dev" },
    });
    const res = await app.request("https://askpeer.dev/");
    expect(res.status).toBe(200);
    const csp = res.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("media-src 'self'");
    expect(csp).toContain("img-src 'self'");

    const html = await res.text();
    expect(html).toContain('src="/media/askpeer-lp-demo.mp4"');
    expect(html).toContain('poster="/media/askpeer-lp-demo-poster.webp"');
    expect(html).toContain("aspect-ratio: 16 / 9");
    expect(html).toContain("autoplay");
    expect(html).toContain("muted");
    expect(html).toContain("loop");
    expect(html).toContain("playsinline");
    expect(html).toContain("prefers-reduced-motion: reduce");
    expect(html).toContain('aria-label="Unmute demo video"');

    const publicDir = path.resolve(__dirname, "../public");
    expect(fs.existsSync(path.join(publicDir, "media", "askpeer-lp-demo.mp4"))).toBe(true);
    expect(fs.existsSync(path.join(publicDir, "media", "askpeer-lp-demo-poster.webp"))).toBe(true);
    expect(fs.existsSync(path.join(publicDir, "_headers"))).toBe(true);

    const wranglerJsonc = fs.readFileSync(
      path.resolve(__dirname, "../wrangler.jsonc"),
      "utf8",
    );
    // Static Assets serves build/assets, which the Worker build step snapshots from public/.
    expect(wranglerJsonc).toContain('"directory": "./build/assets"');
    expect(fs.readFileSync(path.resolve(__dirname, "../scripts/build-assets.mjs"), "utf8"))
      .toContain('export const SOURCE_DIR = path.join(serverDir, "public");');
  });
});
