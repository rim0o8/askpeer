const dev = process.env.WRANGLER_COMMAND === "dev";
if (!dev && process.env.ASKPEER_VERIFIED_DEPLOY !== "1") {
  throw new Error("Use pnpm --filter @askpeer/server run deploy:worker to verify the remote D1 schema before publishing.");
}
if (process.env.ASKPEER_WORKER_SNAPSHOT !== "1") {
  const script = dev ? "dev:worker" : "deploy:worker";
  throw new Error(`Use pnpm --filter @askpeer/server run ${script} to prepare an isolated asset snapshot.`);
}
