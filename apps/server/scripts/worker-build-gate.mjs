import { mediaSizeDrift } from "./media-sizes.mjs";

// Wrangler runs the same build hook for local development.
if (process.env.WRANGLER_COMMAND !== "dev" && process.env.ASKPEER_VERIFIED_DEPLOY !== "1") {
  throw new Error("Use pnpm --filter @askpeer/server run deploy:worker to verify the remote D1 schema before publishing.");
}

// Byte ranges for /media/* are cut using recorded sizes; a stale record would cut wrong bytes.
const drift = mediaSizeDrift();
if (drift.length) {
  throw new Error("src/lib/media-sizes.json does not match public/media. Run node scripts/media-sizes.mjs --write.\n" + drift.join("\n"));
}
