import assert from "node:assert/strict";
import { bytesToHex, hexToBytes, normalizePairingCode } from "../../apps/server/dist/index.js";

for (let i = 0; i < 256; i++) {
  const hex = i.toString(16).padStart(2, "0");
  assert.equal(bytesToHex(hexToBytes(hex.toUpperCase())), hex);
  assert.deepEqual(hexToBytes(bytesToHex(Uint8Array.of(i))), Uint8Array.of(i));
}

for (let i = 0; i < 1_000_000; i++) {
  const digits = String(i).padStart(6, "0");
  const code = digits.slice(0, 3) + "-" + digits.slice(3);
  assert.equal(normalizePairingCode(digits), code);
  assert.equal(normalizePairingCode(code), code);
}

console.log("All 256 byte values round-trip. All 1,000,000 six-digit room codes agree in compact and canonical form.");
