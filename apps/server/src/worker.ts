import { createAskpeerApp, type AskpeerBindings } from "./app.js";
import { type AssetsBinding, serveAssetWithRanges } from "./lib/media-assets.js";
import mediaSizes from "./lib/media-sizes.json";

// Export SQLite-backed Durable Object class for Cloudflare Workers (`new_sqlite_classes = ["PeerRoomDO"]`)
export { PeerRoomDO } from "./lib/peer-room-do.js";

const app = createAskpeerApp({ requireD1: true });

type WorkerEnv = AskpeerBindings & { ASSETS?: AssetsBinding };

// Standard Cloudflare Workers / WinterCG Fetch entrypoint.
// wrangler.jsonc routes /media/* here before Static Assets (`run_worker_first`) because the
// asset server ignores Range, which breaks video seeking. Media skips the D1 readiness gate.
export default {
  fetch(request: Request, env: WorkerEnv = {}, ctx?: unknown): Response | Promise<Response> {
    if (env.ASSETS && new URL(request.url).pathname.startsWith("/media/")) {
      return serveAssetWithRanges(request, env.ASSETS, mediaSizes);
    }
    return app.fetch(request, env, ctx as Parameters<typeof app.fetch>[2]);
  },
};
