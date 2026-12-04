import { blake3 } from "@noble/hashes/blake3";
import { bytesToHex } from "@noble/hashes/utils";
import { createHash } from "node:crypto";
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { cp, writeFile } from "node:fs/promises";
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

function makeDirectoriesRemovable(dir) {
  try {
    const stat = lstatSync(dir);
    if (!stat.isDirectory()) return;
    if ((stat.mode & 0o700) !== 0o700) chmodSync(dir, stat.mode | 0o700);
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) makeDirectoriesRemovable(path.join(dir, entry.name));
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

function removeSnapshot(dir) {
  makeDirectoriesRemovable(dir);
  rmSync(dir, { recursive: true, force: true });
}

function processIsAlive(pid) {
  const id = Number(pid);
  if (!Number.isInteger(id) || id < 1 || id > 0x7fffffff) return true;
  try {
    process.kill(id, 0);
    return true;
  } catch (error) {
    if (error.code === "ESRCH") return false;
    if (error.code === "EPERM") return true;
    throw error;
  }
}

function reapSnapshots() {
  for (const entry of readdirSync(buildDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(buildDir, entry.name);
    const owner = /^worker-([1-9][0-9]{0,9})-[a-zA-Z0-9]{6}$/.exec(entry.name)?.[1];
    if (owner) {
      if (processIsAlive(owner)) continue;
      try {
        // A launcher killed by itself can leave its Wrangler process running.
        const wranglerIsAlive = readdirSync(dir).some(name => {
          const wrangler = /^wrangler-([1-9][0-9]{0,9})$/.exec(name)?.[1];
          return wrangler && processIsAlive(wrangler);
        });
        if (!wranglerIsAlive) removeSnapshot(dir);
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
    } else if (entry.name === "assets" || /^worker-[a-zA-Z0-9]{6}$/.test(entry.name)) {
      // Earlier builds did not record an owner. Make them removable by hand.
      makeDirectoriesRemovable(dir);
    }
  }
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

export async function createWorkerSnapshot({ dev, signal }) {
  mkdirSync(buildDir, { recursive: true });
  reapSnapshots();
  // Record ownership in the directory name so there is no unowned creation window.
  const dir = mkdtempSync(path.join(buildDir, `worker-${process.pid}-`));
  const assetsDir = path.join(dir, "assets");
  const entrypoint = path.join(dir, "worker.ts");
  const cleanup = () => removeSnapshot(dir);
  try {
    await cp(SOURCE_DIR, assetsDir, { recursive: true, filter: file => {
      signal.throwIfAborted();
      return rejectSymlink(file);
    } });
    signal.throwIfAborted();
    // On Unix unlink requires writable directories, even for read-only files.
    makeDirectoriesRemovable(assetsDir);
    for (const file of files(assetsDir)) chmodSync(file, 0o444);
    writeManifest(path.join(dir, "asset-manifest.json"), assetsDir, dev);
    await writeFile(entrypoint, [
      'import { createWorker } from "../../src/worker-app.js";',
      'import manifest from "./asset-manifest.json";',
      'export { PeerRoomDO } from "../../src/worker-app.js";',
      'export default createWorker(manifest);',
      '',
    ].join("\n"));
    return {
      assetsDir, entrypoint, cleanup,
      trackWrangler: pid => writeFileSync(path.join(dir, `wrangler-${pid}`), ""),
    };
  } catch (error) {
    cleanup();
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const sourceIndex = process.argv.indexOf("--source");
  buildLibraryManifest(sourceIndex > 0 ? path.resolve(process.argv[sourceIndex + 1]) : SOURCE_DIR);
}
