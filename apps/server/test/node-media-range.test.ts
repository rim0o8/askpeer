import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

it("serves suffix ranges as the final N bytes for GET and HEAD", async () => {
  const poster = readFileSync(path.resolve(__dirname, "../public/media/askpeer-lp-demo-poster.webp"));
  const server = spawn(process.execPath, [path.resolve(__dirname, "../dist/node.js")], {
    env: { HOST: "127.0.0.1", PORT: "0" }, stdio: ["ignore", "pipe", "inherit"],
  });
  const exited = once(server, "exit");
  try {
    const [banner] = await Promise.race([once(server.stdout, "data"), exited]);
    const origin = String(banner).match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    expect(origin).toBeDefined();
    for (const range of ["bytes=", "bytes=-", "bytes=5-2", "BYTES=9-3", "bytes=0x10-20", "bytes=1e2-", "bytes=+5-", "bytes=1-2-3", "bytes=0-5,8-12", "bytes=-2junk", "bytes=1-2.3"]) {
      for (const method of ["GET", "HEAD"]) {
        const response = await fetch(origin + "/media/askpeer-lp-demo-poster.webp", { method, headers: { Range: range } });
        expect(response.status).toBe(200);
        expect(response.headers.get("content-range")).toBeNull();
        expect(Number(response.headers.get("content-length"))).toBe(poster.length);
        expect(Buffer.from(await response.arrayBuffer()).equals(method === "GET" ? poster : Buffer.alloc(0))).toBe(true);
      }
    }
    for (const [header, start, end] of [["bytes=2-5", 2, 5], ["BYTES=2-5", 2, 5], ["ByTeS=-4", poster.length - 4, poster.length - 1], ["bytes=05-08", 5, 8],
      ["bytes=100-", 100, poster.length - 1], ["bytes=1-999999", 1, poster.length - 1]] as const) {
      for (const file of ["/media/askpeer-lp-demo-poster.webp", "/media/%61skpeer-lp-demo-poster.webp", "/%6Dedia/askpeer-lp-demo-poster%2Ewebp"]) {
        const response = await fetch(origin + file, { headers: { Range: header } });
        expect(response.status, file).toBe(206);
        expect(response.headers.get("content-range")).toBe(`bytes ${start}-${end}/${poster.length}`);
        expect(Buffer.from(await response.arrayBuffer()).equals(poster.subarray(start, end + 1))).toBe(true);
      }
    }
    for (const file of ["/media/..%2F..%2Fpackage.json", "/media/%2e%2e/%2e%2e/package.json"]) {
      expect((await fetch(origin + file, { headers: { Range: "bytes=0-15" } })).status, file).not.toBe(206);
    }
    for (const size of [16, 1, 0, 255, poster.length - 1, poster.length, poster.length + 1]) {
      for (const method of ["GET", "HEAD"]) {
        const res = await fetch(origin + "/media/askpeer-lp-demo-poster.webp", {
          method, headers: { Range: "bytes=-" + size },
        });
        const start = Math.max(0, poster.length - size);
        expect(res.status).toBe(size ? 206 : 416);
        const expectedRange = size ? start + "-" + (poster.length - 1) : "*";
        expect(res.headers.get("content-range")).toBe("bytes " + expectedRange + "/" + poster.length);
        if (size) expect(Number(res.headers.get("content-length"))).toBe(poster.length - start);
        const body = Buffer.from(await res.arrayBuffer());
        expect(body.equals(method === "HEAD" ? Buffer.alloc(0) : poster.subarray(start))).toBe(true);
      }
    }
  } finally {
    server.kill();
    await exited;
  }
});
