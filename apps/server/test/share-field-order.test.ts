import { expect, it, vi } from "vitest";
import { handleMcpRpcMessage } from "../src/lib/mcp.js";
import { InMemoryStorageAdapter } from "../src/lib/storage.js";
import { LocalPeerRoomNamespace } from "../src/lib/peer-room-do.js";
import { LocalGroundedTwinProvider } from "../src/lib/llm.js";
import * as redact from "../src/lib/redact.js";

it("redacts complete fields before limiting stored checkpoint text", async () => {
  const storage = new InMemoryStorageAdapter();
  const caller = await storage.upsertUser({ githubId: 1, githubLogin: "fixture", displayName: null, avatarUrl: null, encryptedGithubToken: "" });
  const room = await storage.createPeerSession({ creatorUserId: caller.id, name: "test" });
  const ctx = { storage, caller, baseUrl: "http://localhost", peerRoomNamespace: new LocalPeerRoomNamespace(), llm: new LocalGroundedTwinProvider() };
  // A harmless sentinel isolates processing order from provider-specific patterns.
  const marker = "SYNTHETIC_PRIVATE_FIELD";
  const spy = vi.spyOn(redact, "redactServerText").mockImplementation(value => value.replaceAll(marker, "[REDACTED]"));
  try {
    for (let offset = 1; offset < marker.length; offset++) {
      const field = (limit: number) => "a".repeat(limit - offset) + marker;
      const expected = (limit: number) => field(limit).replace(marker, "[REDACTED]").slice(0, limit);
      const summary = field(100) + "\n" + " ".repeat(4000 - field(100).length - 1 - offset) + marker;
      await handleMcpRpcMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: {
        name: "share", arguments: { session_id: room.id, summary, branch: field(200), files: [field(400)], decisions: [field(600)], open_questions: [field(600)] },
      } }, ctx);
      const [saved] = await storage.listPeerCheckpointsForSession(room.id);
      expect(saved?.summary).toBe(summary.replaceAll(marker, "[REDACTED]").slice(0, 4000));
      expect(saved).toMatchObject({ title: expected(100), branch: expected(200), files: [expected(400)], decisions: [expected(600)], openQuestions: [expected(600)] });
    }
  } finally { spy.mockRestore(); }
});
