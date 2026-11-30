import { expect, it, vi } from "vitest";
import * as crypto from "../src/lib/crypto.js";
import { InMemoryStorageAdapter } from "../src/lib/storage.js";

it("only commits a fresh room after a free draw, including the last retry", async () => {
  const draw = vi.spyOn(crypto, "mintPairingCode");
  try {
    for (let collisions = 0; collisions <= 21; collisions++) {
      const db = new InMemoryStorageAdapter();
      draw.mockReturnValue("100-001");
      const first = await db.createPeerSession({ creatorUserId: "a", name: "first" });
      draw.mockReset().mockReturnValue("200-002");
      for (let i = 0; i < collisions; i++) draw.mockReturnValueOnce(first.code);
      const next = db.createPeerSession({ creatorUserId: "b", name: "next" });
      if (collisions === 21) {
        await expect(next).rejects.toThrow(/pairing code/i);
        expect(await db.listUserPeerSessions("b")).toHaveLength(0);
      } else {
        expect((await next).code).toBe("200-002");
        expect(await db.listUserPeerSessions("b")).toHaveLength(1);
      }
      expect(draw).toHaveBeenCalledTimes(Math.min(collisions + 1, 21));
      expect((await db.getPeerSessionByCode(first.code))?.id).toBe(first.id);
    }
  } finally {
    draw.mockRestore();
  }
});
