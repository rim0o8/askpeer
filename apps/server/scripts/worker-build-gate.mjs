// Wrangler runs the same build hook for local development.
if (process.env.WRANGLER_COMMAND !== "dev" && process.env.ASKPEER_VERIFIED_DEPLOY !== "1") {
  throw new Error("Use pnpm --filter @askpeer/server run deploy:worker to verify the remote D1 schema before publishing.");
}
