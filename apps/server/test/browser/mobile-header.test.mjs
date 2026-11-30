// pnpm install --frozen-lockfile && pnpm exec playwright-core install chromium
// pnpm --filter @askpeer/server build && node --test apps/server/test/browser/mobile-header.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright-core";
import { createAskpeerApp } from "../../dist/index.js";

test("mobile landing fits the viewport and keeps the sound label on one line", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const html = await (await createAskpeerApp().request("http://localhost/")).text();
    await page.route("**/*", route => route.abort());
    await page.setContent(html);
    await page.setViewportSize({ width: 320, height: 800 });
    const splitWords = await page.locator(".sec-grid").evaluate(section => {
      const walker = document.createTreeWalker(section, NodeFilter.SHOW_TEXT);
      const split = [];
      while (walker.nextNode()) {
        const text = walker.currentNode;
        for (const word of text.textContent.matchAll(/[a-z]{3,}/gi)) {
          const range = document.createRange();
          range.setStart(text, word.index);
          range.setEnd(text, word.index + word[0].length);
          if (range.getClientRects().length > 1) split.push(word[0]);
        }
      }
      return split;
    });
    assert.deepEqual(splitWords, [], "security section splits a word at 320px");
    for (const tab of ["claude", "cursor", "codex", "http", "agent"]) {
      await page.locator("#tab-" + tab).click();
      const split = await page.locator("#cmd-code").evaluate(code => {
        const text = code.firstChild;
        return [...text.textContent.matchAll(/\S+/g)].filter(match => {
          const range = document.createRange();
          range.setStart(text, match.index);
          range.setEnd(text, match.index + match[0].length);
          return range.getClientRects().length > 1;
        }).map(match => match[0]);
      });
      assert.deepEqual(split, [], tab + " command splits a token at 320px");
    }
    await page.locator("#tab-claude").click();
    for (let width = 320; width <= 640; width++) {
      await page.setViewportSize({ width, height: 800 });
      const layout = await page.evaluate(() => ({
        page: document.documentElement.scrollWidth,
        command: document.querySelector(".cmd-line").scrollWidth - document.querySelector(".cmd-line").clientWidth,
        tools: document.querySelector(".tools-grid").scrollWidth - document.querySelector(".tools-grid").clientWidth,
      }));
      assert.equal(layout.page, width, "document width at " + width);
      assert.equal(layout.command, 0, "command overflow at " + width);
      assert.equal(layout.tools, 0, "tool grid overflow at " + width);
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
