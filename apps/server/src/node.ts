import { serve } from "@hono/node-server";
import { createAskpeerApp } from "./app.js";

const port = Number.parseInt(process.env.PORT || "8787", 10);
const hostname = process.env.HOST || "0.0.0.0";

const app = createAskpeerApp();

const server = serve(
  {
    fetch: app.fetch,
    port,
    hostname,
  },
  (info) => {
    process.stdout.write(
      `askpeer Hono server listening on http://${info.address === "0.0.0.0" ? "127.0.0.1" : info.address}:${info.port}\n`,
    );
  },
);

function shutdown() {
  server.close(() => process.exit(0));
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
