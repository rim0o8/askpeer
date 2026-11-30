// pnpm install --frozen-lockfile && pnpm exec playwright-core install chromium
// pnpm --filter @askpeer/server build && node --test apps/server/test/browser/mobile-header.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright-core";
import { createAskpeerApp } from "../../dist/index.js";

test("the mobile demo header keeps its sound label on one line inside the bar", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const html = await (await createAskpeerApp().request("http://localhost/")).text();
    await page.route("**/*", route => route.abort());
    await page.setContent(html);
    for (let width = 320; width <= 640; width++) {
      await page.setViewportSize({ width, height: 800 });
      const label = page.locator("#video-mute-top-label");
      const metrics = await label.evaluate(span => {
        const range = document.createRange();
        range.selectNodeContents(span);
        const bar = span.closest(".video-bar").getBoundingClientRect();
        const button = span.closest("button").getBoundingClientRect();
        return { lines: range.getClientRects().length, left: button.left - bar.left, right: bar.right - button.right };
      });
      assert.equal(metrics.lines, 1, "sound label lines at width " + width);
      assert.ok(metrics.left >= 0 && metrics.right >= 0, "sound button outside bar at width " + width);
    }
  } finally {
    await browser.close();
  }
});
