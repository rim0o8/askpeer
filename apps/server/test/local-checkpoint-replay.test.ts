import { expect, it } from "vitest";
import { LocalGroundedTwinProvider } from "../src/lib/llm.js";
import { handleMcpRpcMessage } from "../src/lib/mcp.js";
import { LocalPeerRoomNamespace, PeerRoomClient } from "../src/lib/peer-room-do.js";
import { InMemoryStorageAdapter } from "../src/lib/storage.js";

it("keeps one local checkpoint per operation during concurrent shares and retries", async () => {
  const storage = new InMemoryStorageAdapter();
  const peerRoomNamespace = new LocalPeerRoomNamespace();
  const caller = await storage.upsertUser({ githubId: 1, githubLogin: "fixture", displayName: null, avatarUrl: null, encryptedGithubToken: "" });
  const room = await storage.createPeerSession({ creatorUserId: caller.id, name: "fixture" });
  const ctx = { caller, storage, peerRoomNamespace, baseUrl: "http://localhost", llm: new LocalGroundedTwinProvider() };
  await Promise.all(Array.from({ length: 16 }, (_, index) =>
    handleMcpRpcMessage({ jsonrpc: "2.0", id: index, method: "tools/call", params: {
      name: "share", arguments: { session_id: room.id, summary: "same text", idempotency_key: "operation-" + (index % 4) },
    } }, ctx)));
  const primary = await storage.listPeerCheckpointsForSession(room.id);
  const projected = await new PeerRoomClient(peerRoomNamespace, room.id).getState();
  expect(primary).toHaveLength(4);
  expect(projected.checkpoints.map(cp => cp.id).sort()).toEqual(primary.map(cp => cp.id).sort());
  // Reconstruct an empty projection from simultaneous deliveries of the
  // durable rows, including duplicate deliveries of each row.
  const replacement = new PeerRoomClient(new LocalPeerRoomNamespace(), room.id);
  await Promise.all([...projected.checkpoints, ...projected.checkpoints].map(cp => replacement.addCheckpoint(cp)));
  expect((await replacement.getState()).checkpoints.map(cp => cp.id).sort()).toEqual(primary.map(cp => cp.id).sort());
});

it("deduplicates only consecutive unkeyed shares by this caller", async () => {
  const storage = new InMemoryStorageAdapter();
  const peerRoomNamespace = new LocalPeerRoomNamespace();
  const caller = await storage.upsertUser({ githubId: 1, githubLogin: "fixture", displayName: null, avatarUrl: null, encryptedGithubToken: "" });
  const room = await storage.createPeerSession({ creatorUserId: caller.id, name: "fixture" });
  const ctx = { caller, storage, peerRoomNamespace, baseUrl: "http://localhost", llm: new LocalGroundedTwinProvider() };
  for (const summary of ["X", "Y", "X", "X"]) {
    await handleMcpRpcMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: {
      name: "share", arguments: { session_id: room.id, summary },
    } }, ctx);
  }
  const primary = await storage.listPeerCheckpointsForSession(room.id);
  expect(primary.map(cp => cp.summary)).toEqual(["X", "Y", "X"]);
  expect((await new PeerRoomClient(peerRoomNamespace, room.id).getState()).checkpoints.map(cp => cp.id))
    .toEqual(primary.map(cp => cp.id));
});
