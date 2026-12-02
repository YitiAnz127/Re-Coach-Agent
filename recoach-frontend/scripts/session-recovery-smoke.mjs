import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const { chromium } = await import(process.env.RECOACH_PLAYWRIGHT_MODULE || "playwright");
const root = fileURLToPath(new URL("../", import.meta.url));
const browser = await chromium.launch({ headless: true });
const savedSession = page => page.evaluate(() => localStorage.getItem("recoach.lastSessionId"));

try {
  for (const demo of [true, false]) {
    process.env.VITE_DEMO_MODE = String(demo);
    process.env.VITE_API_BASE_URL = "/api/v1";
    const vite = await createServer({ root, server: { host: "127.0.0.1", port: 0 }, logLevel: "error" });
    try {
      await vite.listen();
      const page = await browser.newPage({ reducedMotion: "reduce" });
      await page.addInitScript(() => localStorage.setItem("recoach.lastSessionId", "session_saved"));
      const url = vite.resolvedUrls.local[0];
      if (demo) {
        const apiRequests = [];
        await page.route("**/api/**", route => {
          apiRequests.push(route.request().url());
          return route.fulfill({ json: { data: { turns: [] } } });
        });
        await page.goto(url, { waitUntil: "networkidle" });
        const composer = page.locator("#coach-prompt");
        await composer.fill("讲讲反向传播");
        await composer.press("Enter");
        await page.waitForFunction(() => document.querySelector(".assistant-copy")?.textContent &&
          !document.querySelector("#coach-prompt").disabled);
        assert.equal(await savedSession(page), "session_saved");
        await page.getByRole("button", { name: "Performance", exact: true }).click();
        await page.getByRole("button", { name: "New", exact: true }).click();
        await composer.waitFor({ state: "visible" });
        assert.equal(await savedSession(page), "session_saved");
        assert.deepEqual(apiRequests, []);
      } else {
        const history = "**/api/v1/sessions/session_saved/turns";
        await page.route("**/api/v1/meta", route => route.fulfill({ status: 503 }));
        for (const [status, code, expected] of [
          [401, "UNAUTHORIZED", "session_saved"], [404, "SESSION_NOT_FOUND", null],
        ]) {
          await page.route(history, route => route.fulfill({ status, json: { error: { code, retryable: false } } }));
          await page.goto(url, { waitUntil: "networkidle" });
          assert.equal(await savedSession(page), expected, code);
          await page.unroute(history);
        }
      }
      await page.close();
    } finally {
      await vite.close();
    }
  }
  console.log("Session recovery passed in both demo and backend modes.");
} finally {
  await browser.close();
}
