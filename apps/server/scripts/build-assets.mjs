// Builds the Static Assets directory and the manifest the Worker uses for byte ranges.
//
// public/ is copied to build/assets/, which wrangler serves (dev) and uploads (deploy), and
// build/asset-manifest.json records, from those exact files, each media file's size and the
// ETag the asset server will send for it. The Worker uses a size only when the response ETag
// matches, so a size can never describe different bytes. Both outputs are generated, never
// committed or edited by hand.
//
// The snapshot is made read-only and is never rewritten while wrangler dev runs (the dev
// build hook only re-derives the manifest), so files cannot change under an issued ETag.
//
//   node scripts/build-assets.mjs                 production ETags (deploy, build, tests)
//   node scripts/build-assets.mjs --dev           wrangler dev ETags
//   node scripts/build-assets.mjs --source DIR    snapshot DIR instead of public/
import { blake3 } from "@noble/hashes/blake3";
import { bytesToHex } from "@noble/hashes/utils";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const serverDir = fileURLToPath(new URL("../", import.meta.url));
export const SOURCE_DIR = path.join(serverDir, "public");
export const ASSETS_DIR = path.join(serverDir, "build/assets");
export const MANIFEST_PATH = path.join(serverDir, "build/asset-manifest.json");

/** Cloudflare's asset ETag: what wrangler uploads as the asset hash (BLAKE3 of base64 content + extension). */
export function productionEtag(bytes, file) {
  const input = Buffer.from(bytes).toString("base64") + path.extname(file).slice(1);
  return bytesToHex(blake3(new TextEncoder().encode(input))).slice(0, 32);
}

/** wrangler dev's asset ETag: SHA-256 of the absolute file path and its mtime, first 16 bytes. */
export function devEtag(file) {
  return createHash("sha256").update(file + statSync(file).mtimeMs.toString()).digest().subarray(0, 16).toString("hex");
}

function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`Symbolic links are not supported in assets: ${full}`);
    return entry.isDirectory() ? files(full) : [full];
  });
}

function setMode(dir, fileMode, dirMode) {
  if (!existsSync(dir)) return;
  if (dirMode === 0o755) chmodSync(dir, dirMode);
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) setMode(full, fileMode, dirMode);
    else chmodSync(full, fileMode);
  }
  if (dirMode !== 0o755) chmodSync(dir, dirMode);
}

/**
 * Replaces build/assets with a read-only copy of `source`. Leaves it untouched (same files,
 * same mtimes, so the same dev ETags) when it already holds exactly those bytes.
 */
export function snapshotAssets(source = SOURCE_DIR) {
  if (snapshotMatches(source)) return;
  setMode(ASSETS_DIR, 0o644, 0o755);
  rmSync(ASSETS_DIR, { recursive: true, force: true });
  mkdirSync(path.dirname(ASSETS_DIR), { recursive: true });
  cpSync(source, ASSETS_DIR, { recursive: true });
  setMode(ASSETS_DIR, 0o444, 0o555);
}

/** Derives the manifest from the files in build/assets: decoded path → { size, etag }. */
export function assetManifest({ dev = false } = {}) {
  const manifest = {};
  for (const file of files(ASSETS_DIR).sort()) {
    const route = "/" + path.relative(ASSETS_DIR, file).split(path.sep).join("/");
    if (!route.startsWith("/media/")) continue;
    manifest[route] = { size: lstatSync(file).size, etag: dev ? devEtag(file) : productionEtag(readFileSync(file), file) };
  }
  return manifest;
}

export function writeManifest(options) {
  mkdirSync(path.dirname(MANIFEST_PATH), { recursive: true });
  writeFileSync(MANIFEST_PATH, JSON.stringify(assetManifest(options), null, 2) + "\n");
}

/** True when build/assets holds exactly the files and bytes of `source`. */
export function snapshotMatches(source = SOURCE_DIR) {
  if (!existsSync(ASSETS_DIR)) return false;
  const rel = dir => files(dir).map(f => path.relative(dir, f)).sort();
  const [a, b] = [rel(source), rel(ASSETS_DIR)];
  return a.length === b.length && a.every((f, i) => f === b[i]
    && readFileSync(path.join(source, f)).equals(readFileSync(path.join(ASSETS_DIR, f))));
}

export function buildAssets({ dev = false, source = SOURCE_DIR } = {}) {
  snapshotAssets(source);
  writeManifest({ dev });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const sourceIndex = process.argv.indexOf("--source");
  buildAssets({ dev: process.argv.includes("--dev"), source: sourceIndex > 0 ? path.resolve(process.argv[sourceIndex + 1]) : SOURCE_DIR });
}
