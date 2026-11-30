import { expect, it, vi } from "vitest";
import { createAskpeerApp } from "../src/app.js";

it("rejects oversized consent text using its UTF-8 byte length", async () => {
  const app = createAskpeerApp();
  const response = await app.request("http://localhost/oauth/authorize", {
    method: "POST", body: new URLSearchParams({ display_name: "界".repeat(21846) }),
  });
  expect(response.status).toBe(413);
  expect(await response.text()).toContain("65536");
});

it("checks nested tool arguments before reading room state", async () => {
  const { handleMcpRpcMessage } = await import("../src/lib/mcp.js");
  const { InMemoryStorageAdapter } = await import("../src/lib/storage.js");
  const { LocalGroundedTwinProvider } = await import("../src/lib/llm.js");
  const { LocalPeerRoomNamespace } = await import("../src/lib/peer-room-do.js");
  const storage = new InMemoryStorageAdapter();
  const caller = await storage.upsertUser({ githubId: 1, githubLogin: "fixture", displayName: null, avatarUrl: null, encryptedGithubToken: "" });
  const ctx = { storage, caller, llm: new LocalGroundedTwinProvider(), peerRoomNamespace: new LocalPeerRoomNamespace(), baseUrl: "http://localhost" };
  for (const [name, field] of [["ask", "question"], ["inbox", "answer"], ["share", "summary"], ["share", "files"]] as const) {
    const text = " ".repeat(65537);
    const result = await handleMcpRpcMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: {
      name, arguments: { action: "reply", [field]: field === "files" ? [text] : text },
    } }, ctx);
    expect(result?.error?.message).toContain("65536");
    expect(result?.error?.message).toContain(field);
  }
  const redact = await import("../src/lib/redact.js");
  const scrub = vi.spyOn(redact, "redactServerText");
  try {
    const args = { summary: "Document", files: Array(5).fill("x".repeat(65536)) };
    const result = await handleMcpRpcMessage({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "share", arguments: args } }, ctx);
    expect(result?.error?.message).toContain("262144");
    expect(scrub).not.toHaveBeenCalled();
  } finally {
    scrub.mockRestore();
  }
});

it("accepts a field exactly at the limit", async () => {
  const { textLimitError } = await import("../src/lib/redact.js");
  expect(textLimitError("😀".repeat(16384))).toBeNull();
  expect(textLimitError("😀".repeat(16384) + "x")).toContain("65536");
});

it.each([
  ["environment line", "LOG_LEVEL=info # normal configuration\n"],
  ["URL scheme", "service.example://host/path "],
  ["inline environment", "configured EXAMPLE_SECRET=fixture; "],
  ["JWT", "eyJdocument00.eyJdocument00.document00 "],
  ["PEM", "-----BEGIN PRIVATE KEY-----\nfixture\n-----END PRIVATE KEY-----\n"],
])("bounds scrub time as ordinary %s input grows", async (_label, unit) => {
  const { redactServerText } = await import("../src/lib/redact.js");
  const median = (count: number) => {
    const input = unit.repeat(count);
    const samples = Array.from({ length: 7 }, () => {
      const start = performance.now();
      redactServerText(input);
      return performance.now() - start;
    });
    return samples.sort((a, b) => a - b)[3]!;
  };
  median(8);
  const small = median(32);
  expect(median(256)).toBeLessThan(Math.max(5, small * 24));
});

it("scrubs an incomplete private key through the end of the field", async () => {
  const { redactServerText } = await import("../src/lib/redact.js");
  expect(redactServerText("before\n-----BEGIN PRIVATE KEY-----\nfixture"))
    .toBe("before\n[REDACTED]");
});

it("shares the UTF-8 text allowance across items in a batch", async () => {
  const { textLimitError } = await import("../src/lib/redact.js");
  const field = "😀".repeat(16384);
  const batch = Array.from({ length: 4 }, () => ({ params: { arguments: { summary: field } } }));
  expect(textLimitError(batch)).toBeNull();
  expect(textLimitError([...batch, { extra: "x" }])).toContain("262144");
});

it("scrubs a near-budget share within a bounded local CPU allowance", async () => {
  const { InMemoryStorageAdapter } = await import("../src/lib/storage.js");
  const { LocalPeerRoomNamespace } = await import("../src/lib/peer-room-do.js");
  const { LocalGroundedTwinProvider } = await import("../src/lib/llm.js");
  const { handleMcpRpcMessage } = await import("../src/lib/mcp.js");
  const storage = new InMemoryStorageAdapter();
  const caller = await storage.upsertUser({ githubId: 1, githubLogin: "fixture", displayName: null, avatarUrl: null, encryptedGithubToken: "" });
  const room = await storage.createPeerSession({ creatorUserId: caller.id, name: "fixture" });
  const ctx = { storage, caller, peerRoomNamespace: new LocalPeerRoomNamespace(), llm: new LocalGroundedTwinProvider(), baseUrl: "http://localhost" };
  const field = "documented setting ".repeat(100).slice(0, 1820);
  const args = { session_id: room.id, title: field, summary: field, branch: field,
    decisions: Array(30).fill(field), open_questions: Array(30).fill(field), files: Array(80).fill(field) };
  const before = process.cpuUsage();
  const response = await handleMcpRpcMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "share", arguments: args } }, ctx);
  const cpu = process.cpuUsage(before);
  expect(response?.result).toMatchObject({ structuredContent: { ok: true } });
  expect(cpu.user + cpu.system).toBeLessThan(500_000);
});

it("enforces the aggregate budget at the authenticated HTTP batch entry point", async () => {
  const { InMemoryStorageAdapter } = await import("../src/lib/storage.js");
  const { hashApiToken } = await import("../src/lib/crypto.js");
  const storage = new InMemoryStorageAdapter();
  const caller = await storage.upsertUser({ githubId: 1, githubLogin: "fixture", displayName: null, avatarUrl: null, encryptedGithubToken: "" });
  const token = "ap_batch_fixture";
  await storage.createApiToken(await hashApiToken(token), caller.id);
  const app = createAskpeerApp({ storage });
  const batch = Array.from({ length: 5 }, (_, id) => ({ jsonrpc: "2.0", id, method: "ping", params: { summary: "x".repeat(65536) } }));
  const request = (items: typeof batch) => app.request("http://localhost/mcp", { method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify(items) });
  expect((await request(batch.slice(0, 2))).status).toBe(200);
  const response = await request(batch);
  expect(response.status).toBe(413);
  expect(await response.text()).toContain("262144");
});
