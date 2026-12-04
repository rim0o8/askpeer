import { createAskpeerApp, type AskpeerBindings } from "./app.js";
import { type AssetManifest, type AssetsBinding, serveAssetWithRanges } from "./lib/media-assets.js";
import { mediaAssetPath } from "./lib/media-path.js";

// Export SQLite-backed Durable Object class for Cloudflare Workers (`new_sqlite_classes = ["PeerRoomDO"]`)
export { PeerRoomDO } from "./lib/peer-room-do.js";

const app = createAskpeerApp({ requireD1: true });

type WorkerEnv = AskpeerBindings & { ASSETS?: AssetsBinding };

/**
 * Standard Cloudflare Workers / WinterCG Fetch entrypoint.
 * wrangler.jsonc sets `run_worker_first: true`: Static Assets ignores Range (which breaks
 * video seeking), so every request reaches this one routing point. Paths that decode to
 * /media/ are served from ASSETS with byte ranges and skip
 * the D1 readiness gate; everything else goes to the app.
 */
export function createWorker(manifest: AssetManifest) {
  return {
    fetch(request: Request, env: WorkerEnv = {}, ctx?: unknown): Response | Promise<Response> {
      const media = env.ASSETS ? mediaAssetPath(new URL(request.url).pathname) : null;
      if (media !== null) {
        const waitUntil = (ctx as { waitUntil?: (promise: Promise<unknown>) => void } | undefined)?.waitUntil?.bind(ctx);
        return serveAssetWithRanges(request, env.ASSETS!, media, manifest, waitUntil);
      }
      return app.fetch(request, env, ctx as Parameters<typeof app.fetch>[2]);
    },
  };
}
