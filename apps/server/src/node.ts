import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { createAskpeerApp } from "./app.js";

const port = Number.parseInt(process.env.PORT || "8787", 10);
const hostname = process.env.HOST || "0.0.0.0";

const app = createAskpeerApp();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(__dirname, "../public");

const STATIC_MIME: Record<string, string> = {
  ".mp4": "video/mp4",
  ".webp": "image/webp",
  ".png": "image/png",
  ".svg": "image/svg+xml; charset=utf-8",
};

function tryServeLocalMedia(request: Request): Response | null {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const url = new URL(request.url);
  if (!url.pathname.startsWith("/media/")) return null;

  const rel = path.normalize(url.pathname).replace(/^(\.\.[/\\])+/, "");
  const filePath = path.join(publicDir, rel);
  if (!filePath.startsWith(path.join(publicDir, "media") + path.sep)) {
    return null;
  }
  if (!fs.existsSync(filePath)) return null;

  const stat = fs.statSync(filePath);
  if (!stat.isFile()) return null;

  const ext = path.extname(filePath).toLowerCase();
  const contentType = STATIC_MIME[ext] ?? "application/octet-stream";
  const baseHeaders: Record<string, string> = {
    "Content-Type": contentType,
    "Accept-Ranges": "bytes",
    "Cache-Control": "public, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
  };

  const rangeHeader = request.headers.get("range");
  if (rangeHeader?.startsWith("bytes=") && rangeHeader !== "bytes=" && rangeHeader !== "bytes=-") {
    const [rawStart, rawEnd] = rangeHeader.slice(6).split("-");
    const total = stat.size;
    const start = rawStart ? Number.parseInt(rawStart, 10) : Math.max(0, total - Number(rawEnd));
    const end = rawStart && rawEnd ? Math.min(Number.parseInt(rawEnd, 10), total - 1) : total - 1;
    if ((!rawStart && !/^\d+$/.test(rawEnd ?? "")) || Number.isNaN(start) || Number.isNaN(end) || start > end || start >= total) {
      return new Response(null, {
        status: 416,
        headers: { ...baseHeaders, "Content-Range": `bytes */${total}` },
      });
    }
    const chunkLength = end - start + 1;
    const headers = {
      ...baseHeaders,
      "Content-Range": `bytes ${start}-${end}/${total}`,
      "Content-Length": String(chunkLength),
    };
    if (request.method === "HEAD") {
      return new Response(null, { status: 206, headers });
    }
    const buf = Buffer.alloc(chunkLength);
    const fd = fs.openSync(filePath, "r");
    try {
      fs.readSync(fd, buf, 0, chunkLength, start);
    } finally {
      fs.closeSync(fd);
    }
    return new Response(buf, { status: 206, headers });
  }

  const headers = { ...baseHeaders, "Content-Length": String(stat.size) };
  if (request.method === "HEAD") {
    return new Response(null, { status: 200, headers });
  }
  return new Response(fs.readFileSync(filePath), { status: 200, headers });
}

const server = serve(
  {
    fetch: (req, env) => {
      const staticRes = tryServeLocalMedia(req);
      if (staticRes) return staticRes;
      return app.fetch(req, env);
    },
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
