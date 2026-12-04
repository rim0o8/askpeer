import { ASSETS_DIR, buildAssets, snapshotMatches, writeManifest } from "./build-assets.mjs";
import { existsSync } from "node:fs";

// Wrangler runs the same build hook for local development.
const dev = process.env.WRANGLER_COMMAND === "dev";
if (!dev && process.env.ASKPEER_VERIFIED_DEPLOY !== "1") {
  throw new Error("Use pnpm --filter @askpeer/server run deploy:worker to verify the remote D1 schema before publishing.");
}

// Static Assets and the Worker's size manifest are built here, from the same files.
if (!dev) {
  buildAssets();
} else {
  // wrangler dev may already be serving build/assets: never rewrite it here, only re-derive
  // the manifest from it, so no file changes under an ETag the asset server has issued.
  if (!existsSync(ASSETS_DIR)) buildAssets({ dev: true });
  else writeManifest({ dev: true });
  if (!snapshotMatches()) {
    console.warn("build/assets differs from public/. Stop wrangler dev and run `pnpm --filter @askpeer/server assets` to refresh it.");
  }
}
