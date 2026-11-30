import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";

const tracked = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" }).split("\0").filter(Boolean);
function lines(files) {
  return files.reduce((count, file) => count + (readFileSync(file, "utf8").match(/[^\n]+\n?|\n/g) ?? []).length, 0);
}

console.log("| Package | Runtime LOC | Test LOC | Direct runtime / dev dependencies | Emitted JS bytes / gzip |\n|---|---:|---:|---:|---:|");
const packages = ["packages/cli", "apps/server"];
for (const dir of [".", ...packages]) {
  const manifest = JSON.parse(readFileSync(path.join(dir, "package.json")));
  const files = tracked.filter(f => f.startsWith(dir + "/")).map(f => f.slice(dir.length + 1));
  const count = regex => lines(files.filter(f => regex.test(f)).map(f => path.join(dir, f)));
  const artifacts = dir === "." ? [] : readdirSync(dir + "/dist").filter(f => f.endsWith(".js"));
  let bytes = 0, compressed = 0;
  for (const file of artifacts) {
    const data = readFileSync(dir + "/dist/" + file);
    bytes += data.length;
    compressed += gzipSync(data).length;
  }
  console.log("| %s | %d | %d | %d / %d | %d / %d |", manifest.name,
    count(/^(src|bin|db)\/.*\.(ts|js|sql)$/), count(/^test\/.*\.ts$/),
    Object.keys(manifest.dependencies ?? {}).length, Object.keys(manifest.devDependencies ?? {}).length,
    bytes, compressed);
}
const worker = readFileSync("apps/server/dist/worker.js");
console.log("\nStandalone worker %d bytes (%d gzip).", worker.length, gzipSync(worker).length);
for (const file of tracked.filter(f => f.startsWith("apps/server/public/media/"))) {
  console.log("- %s %d bytes", path.basename(file), statSync(file).size);
}

const temp = mkdtempSync(path.join(tmpdir(), "askpeer-bench-"));
try {
  console.log("\n| Package | Unit | Integration | Subprocess/build | Wall seconds |\n|---|---:|---:|---:|---:|");
  const suiteStart = performance.now();
  for (const dir of packages) {
    const output = path.join(temp, "report.json");
    const start = performance.now();
    execFileSync("pnpm", ["exec", "vitest", "run", "--reporter=json", "--outputFile", output], { cwd: dir, stdio: ["ignore", "pipe", "inherit"] });
    const seconds = (performance.now() - start) / 1000;
    const counts = [0, 0, 0];
    for (const suite of JSON.parse(readFileSync(output)).testResults) {
      for (const test of suite.assertionResults) {
        if (test.status !== "passed") throw Error("Incomplete test: " + test.title);
        // Classify at the outermost exercised boundary; parser and filesystem
        // fixtures are integrations even when the test also checks pure logic.
        const title = test.title;
        if (/executes every code path|bundles a zero-Node|writes 0600/.test(title)) counts[2]++;
        else if (/redact\.test\.ts$/.test(suite.name) || /normalizes SSH|scrubs inline|supports GeminiFlashFetchProvider/.test(title)) counts[0]++;
        else counts[1]++;
      }
    }
    console.log("| %s | %d | %d | %d | %s |", dir, ...counts, seconds.toFixed(2));
  }
  console.log("\nSequential suite wall time %s s.", ((performance.now() - suiteStart) / 1000).toFixed(2));
} finally {
  rmSync(temp, { recursive: true, force: true });
}
