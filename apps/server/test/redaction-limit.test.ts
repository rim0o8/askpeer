import { expect, it } from "vitest";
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
  }
});

it("accepts a field exactly at the limit", async () => {
  const { exceedsFieldLimit } = await import("../src/lib/redact.js");
  expect(exceedsFieldLimit("😀".repeat(16384))).toBe(false);
  expect(exceedsFieldLimit("😀".repeat(16384) + "x")).toBe(true);
});
