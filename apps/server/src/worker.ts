import { createAskpeerApp } from "./app.js";

// Export SQLite-backed Durable Object class for Cloudflare Workers (`new_sqlite_classes = ["PeerRoomDO"]`)
export { PeerRoomDO } from "./lib/peer-room-do.js";

// Standard Cloudflare Workers / WinterCG Fetch entrypoint (`export default app`)
const app = createAskpeerApp({ requireD1: true });

export default app;
