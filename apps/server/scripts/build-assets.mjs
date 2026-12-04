import { blake3 } from "@noble/hashes/blake3";
import { bytesToHex } from "@noble/hashes/utils";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const serverDir = fileURLToPath(new URL("../", import.meta.url));
export const SOURCE_DIR = path.join(serverDir, "public");
const buildDir = path.join(serverDir, "build");

/** Cloudflare's asset ETag: what Wrangler uploads as the asset hash (BLAKE3 of base64 content + extension). */
export function productionEtag(bytes, file) {
  const input = Buffer.from(bytes).toString("base64") + path.extname(file).slice(1);
  return bytesToHex(blake3(new TextEncoder().encode(input))).slice(0, 32);
}

/** Wrangler dev's asset ETag: SHA-256 of the absolute file path and its mtime, first 16 bytes. */
function devEtag(file, mtimeMs) {
  return createHash("sha256").update(file + mtimeMs.toString()).digest().subarray(0, 16).toString("hex");
}

function rejectSymlink(file) {
  if (lstatSync(file).isSymbolicLink()) throw new Error(`Symbolic links are not supported in assets: ${file}`);
  return true;
}

function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) rejectSymlink(full);
    return entry.isDirectory() ? files(full) : [full];
  });
}

function setMode(dir, fileMode, dirMode) {
  if (dirMode === 0o755) chmodSync(dir, dirMode);
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) setMode(full, fileMode, dirMode);
    else chmodSync(full, fileMode);
  }
  if (dirMode !== 0o755) chmodSync(dir, dirMode);
}

function writeManifest(manifestPath, assetsDir, dev) {
  const manifest = {};
  for (const file of files(assetsDir).sort()) {
    const route = "/" + path.relative(assetsDir, file).split(path.sep).join("/");
    if (!route.startsWith("/media/")) continue;
    if (dev) {
      const { size, mtimeMs } = statSync(file);
      manifest[route] = { size, etag: devEtag(file, mtimeMs) };
    } else {
      const bytes = readFileSync(file);
      manifest[route] = { size: bytes.length, etag: productionEtag(bytes, file) };
    }
  }
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
}

// The library and unit tests use their own manifest. Publish it in one rename so
// overlapping library builds always read a complete JSON file.
function buildLibraryManifest(source) {
  mkdirSync(buildDir, { recursive: true });
  const scratch = mkdtempSync(path.join(buildDir, "manifest-"));
  const manifestPath = path.join(scratch, "asset-manifest.json");
  try {
    writeManifest(manifestPath, source, false);
    renameSync(manifestPath, path.join(buildDir, "asset-manifest.json"));
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

export function createWorkerSnapshot({ dev }) {
  mkdirSync(buildDir, { recursive: true });
  const dir = mkdtempSync(path.join(buildDir, "worker-"));
  const assetsDir = path.join(dir, "assets");
  const entrypoint = path.join(dir, "worker.ts");
  const cleanup = () => {
    if (existsSync(assetsDir)) setMode(assetsDir, 0o644, 0o755);
    rmSync(dir, { recursive: true, force: true });
  };
  try {
    cpSync(SOURCE_DIR, assetsDir, { recursive: true, filter: rejectSymlink });
    setMode(assetsDir, 0o444, 0o555);
    writeManifest(path.join(dir, "asset-manifest.json"), assetsDir, dev);
    writeFileSync(entrypoint, [
      'import { createWorker } from "../../src/worker-app.js";',
      'import manifest from "./asset-manifest.json";',
      'export { PeerRoomDO } from "../../src/worker-app.js";',
      'export default createWorker(manifest);',
      '',
    ].join("\n"));
    return { assetsDir, entrypoint, cleanup };
  } catch (error) {
    cleanup();
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const sourceIndex = process.argv.indexOf("--source");
  buildLibraryManifest(sourceIndex > 0 ? path.resolve(process.argv[sourceIndex + 1]) : SOURCE_DIR);
}
