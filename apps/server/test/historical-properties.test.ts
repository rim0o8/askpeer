import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { GeminiFlashFetchProvider } from "../src/lib/llm.js";
import { renderInstallSh } from "../src/routes/install-sh.js";

it("preserves fetch receiver and the explicit input model across provider configurations", async () => {
  for (const injected of [false, true]) {
    for (const model of [undefined, "fixture-a", "google/fixture-b"]) {
      for (const question of ["", "two words", "日本語"]) {
        async function transport(this: unknown, input: RequestInfo | URL, init?: RequestInit) {
          expect(this === undefined || this === globalThis, JSON.stringify({ injected, model, question })).toBe(true);
          expect(String(input)).toContain((model?.replace(/^google\//, "") || "gemini-3.8-flash") + ":generateContent");
          expect(JSON.parse(String(init?.body)).contents[0].parts[0].text).toContain(question);
          return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({
            needs_human: true, answer: "fixture answer", citations: [],
          }) }] } }] });
        }
        vi.stubGlobal("fetch", transport);
        try {
          const provider = new GeminiFlashFetchProvider({
            apiKey: "fixture", model, fetchImpl: injected ? transport : undefined,
          });
          const answer = await provider.answerAsPeerTwin({
            repo: "fixture/repo", question, memories: [], snapshot: {
              userId: "1", githubLogin: "bench", displayName: "Bench", avatarUrl: null,
              repo: "fixture/repo", branch: "main", touchedFiles: [], latestTitle: "fixture",
              gitStatus: [], recentCommits: [], sessions: [], updatedAt: "2026-01-01T00:00:00Z",
            },
          });
          expect(answer.answer).toBe("fixture answer");
        } finally {
          vi.unstubAllGlobals();
        }
      }
    }
  }
});

it("selects the offline or npx path and preserves argv for every installer fixture", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "askpeer-install-property-"));
  const log = path.join(dir, "argv");
  const stub = (name: string, body: string) =>
    writeFileSync(path.join(dir, name), "#!/bin/sh\n" + body, { mode: 0o755 });
  try {
    stub("node", "echo 22");
    stub("npm", 'echo "registry check" >&2; exit "$VIEW_STATUS"');
    stub("npx", 'printf "%s\\000" "$@" > "$ARGS_FILE"');
    // Stop at the first offline download; the fixture never reaches an installer.
    stub("curl", "exit 17");
    const canonical = "https://askpeer.dev";
    for (const base of [canonical, "http://localhost:8787"]) {
      for (const extra of [[], [""], ["--flag", "two words"], ["日本語", "50%"]]) {
        for (const viewStatus of [0, 1]) {
          rmSync(log, { force: true });
          const fixture = { base, extra, viewStatus };
          const result = spawnSync("/bin/sh", ["-s", "--", ...extra], {
            input: renderInstallSh(base), encoding: "utf8",
            env: { PATH: dir + ":/usr/bin:/bin", HOME: dir, TMPDIR: dir, VIEW_STATUS: String(viewStatus), ARGS_FILE: log },
          });
          expect(result.stderr, JSON.stringify(fixture)).toBe("");
          expect(result.status, JSON.stringify(fixture)).toBe(viewStatus === 0 ? 0 : 17);
          if (viewStatus === 0) {
            const expected = ["-y", "askpeer@latest", "init",
              ...(base === canonical ? [] : ["--base-url", base]), ...extra, ""];
            expect(readFileSync(log, "utf8").split("\0")).toEqual(expected);
          } else {
            expect(() => readFileSync(log)).toThrow(/ENOENT/);
          }
        }
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
