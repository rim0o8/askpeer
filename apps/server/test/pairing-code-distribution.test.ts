import { expect, it, vi } from "vitest";
import { mintPairingCode } from "../src/lib/crypto.js";

it("accepts every full residue block and retries the incomplete uint32 tail", () => {
  const block = 900_000;
  const cutoff = 2 ** 32 - ((2 ** 32) % block);
  const draws = vi.spyOn(crypto, "getRandomValues");
  try {
    for (const start of [0, block, cutoff - block]) {
      for (const offset of [0, 1, 99_999, 100_000, block - 1]) {
        for (const prefix of [[], [cutoff], [2 ** 32 - 1, cutoff]]) {
          const sequence = [...prefix, start + offset];
          draws.mockClear().mockImplementation(array => {
            if (!(array instanceof Uint32Array) || !sequence.length) throw Error("Unexpected draw");
            array[0] = sequence.shift()!;
            return array;
          });
          const digits = String(100_000 + offset);
          expect(mintPairingCode()).toBe(digits.slice(0, 3) + "-" + digits.slice(3));
          expect(sequence).toHaveLength(0);
        }
      }
    }
  } finally {
    draws.mockRestore();
  }
});
