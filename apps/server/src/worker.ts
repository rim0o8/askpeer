import { createAskpeerApp } from "./app.js";

// Standard Cloudflare Workers / WinterCG Fetch entrypoint (`export default app`)
const app = createAskpeerApp();

export default app;
