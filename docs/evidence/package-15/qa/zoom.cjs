// Native tab zoom, disposable Chromium profile. No permissions or content scripts.
const { chromium, expect } = require("@playwright/test");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const { pathToFileURL } = require("node:url");
const assert = require("node:assert/strict");
const root = path.resolve(__dirname, ".."),
  url = pathToFileURL(root + "/index.html").href;
(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "p15zoom-")),
    ext = path.join(tmp, "probe");
  fs.mkdirSync(ext);
  fs.writeFileSync(
    ext + "/manifest.json",
    JSON.stringify({
      name: "Local zoom test",
      version: "1.0",
      manifest_version: 3,
      background: { service_worker: "zoom.js" },
    }),
  );
  fs.writeFileSync(ext + "/zoom.js", "chrome.runtime.onInstalled.addListener(()=>{});");
  const context = await chromium.launchPersistentContext(tmp + "/profile", {
    channel: "chromium",
    headless: true,
    viewport: { width: 1440, height: 900 },
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
  });
  try {
    const worker =
      context.serviceWorkers()[0] || (await context.waitForEvent("serviceworker", { timeout: 12000 }));
    const p = context.pages()[0];
    await p.goto(url);
    const zoom = await worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      await chrome.tabs.setZoom(tab.id, 2);
      return chrome.tabs.getZoom(tab.id);
    });
    assert.equal(zoom, 2);
    await expect.poll(() => p.evaluate(() => window.innerWidth)).toBe(720);
    const result = [];
    for (const n of [1, 2, 3, 4]) {
      await p.goto(url + "#" + n);
      await p.locator("#case").waitFor();
      for (const action of [
        [],
        ["history", "machine-a"],
        ["menu", "estimate"],
        ["request", "coach", "offer", "client", "slot-0"],
        ["review"],
      ][n]) {
        const target = p.locator(`button[data-act="${action}"]:visible`).last();
        await target.focus();
        await p.keyboard.press("Enter");
      }
      const actual = await p.evaluate(() => ({
        width: innerWidth,
        height: innerHeight,
        dpr: devicePixelRatio,
        overflow: [
          document.documentElement,
          ...document.querySelectorAll("dialog[open],button,main,aside,section,dd"),
        ].filter((e) => e.clientWidth && e.scrollWidth > e.clientWidth + 1).length,
      }));
      assert.equal(actual.overflow, 0);
      assert.equal(actual.width, 720);
      assert(
        (await p.locator("body").innerText()).includes(
          ["", "Сиденье 4", "13 мин 30 с", "Подтвердить перенос", "Решение тренера"][n],
        ),
      );
      if (n < 3) await p.keyboard.press("Escape");
      result.push({ n, zoom, ...actual, keyboard: "PASS" });
      console.log(n, actual);
    }
    fs.writeFileSync(__dirname + "/zoom.json", JSON.stringify(result, null, 2) + "\n");
  } finally {
    await context.close();
  }
})().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
