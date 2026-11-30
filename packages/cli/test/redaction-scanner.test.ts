import { readFileSync } from "node:fs";
import ts from "typescript";
import { expect, it } from "vitest";

// Inspect the actual regex literals without running a worst-case input.
// These checks pin the four scanner changes separately from wall-clock tests.
const source = ts.createSourceFile("redaction-core.ts", readFileSync(
  new URL("../src/redaction-core.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
const patterns: RegExp[] = [];
function visit(node: ts.Node) {
  if (ts.isRegularExpressionLiteral(node)) {
    const end = node.text.lastIndexOf("/");
    patterns.push(new RegExp(node.text.slice(1, end), node.text.slice(end + 1)));
  }
  ts.forEachChild(node, visit);
}
visit(source);

it.each([
  ["scheme", "prefix-redis://guest:fixture@localhost", "redis", "://"],
  ["JWT", "prefix-eyJdocument00.eyJdocument00.signature", "eyJ", "."],
])("never restarts the global %s scanner inside the same run", (_, input, interior, separator) => {
  const start = input.indexOf(interior);
  for (const regex of patterns.filter(pattern => pattern.global)) {
    regex.lastIndex = start;
    const match = regex.exec(input);
    if (match?.index === start) expect(match[0]).not.toContain(separator);
  }
});

it("collects the entire environment value before separating trailing whitespace", () => {
  const line = "AB=example   # note";
  const matches = patterns.filter(p => p.multiline).map(p => { p.lastIndex = 0; return p.exec(line); });
  expect(matches.some(m => m?.includes("example   "))).toBe(true);
});

it("collects ordinary inline keys before testing their sensitivity", () => {
  const input = "configured FEATURE_FLAG=on";
  expect(patterns.some(p => {
    if (!p.global) return false;
    p.lastIndex = 0;
    const m = p.exec(input);
    return m?.[0] === "FEATURE_FLAG=" && m[1] === "FEATURE_FLAG";
  })).toBe(true);
});
