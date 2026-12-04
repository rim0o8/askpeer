// The Worker cuts byte ranges from Static Assets, whose responses to the Worker carry no
// Content-Length. src/lib/media-sizes.json records each public/media file's size; this
// module checks it against public/ and can rewrite it (`node scripts/media-sizes.mjs --write`).
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const root = new URL("../", import.meta.url);
const manifestUrl = new URL("src/lib/media-sizes.json", root);

export function actualMediaSizes() {
  const dir = new URL("public/media/", root);
  return Object.fromEntries(readdirSync(dir).filter(name => statSync(new URL(name, dir)).isFile()).sort()
    .map(name => ["/media/" + name, statSync(new URL(name, dir)).size]));
}

/** Returns a description of every mismatch between the manifest and public/media. */
export function mediaSizeDrift() {
  const recorded = JSON.parse(readFileSync(manifestUrl, "utf8"));
  const actual = actualMediaSizes();
  return [...new Set([...Object.keys(recorded), ...Object.keys(actual)])].sort()
    .filter(path => recorded[path] !== actual[path])
    .map(path => `${path}: recorded ${recorded[path] ?? "none"}, actual ${actual[path] ?? "none"}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href && process.argv.includes("--write")) {
  writeFileSync(manifestUrl, JSON.stringify(actualMediaSizes(), null, 2) + "\n");
}
