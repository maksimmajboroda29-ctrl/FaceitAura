import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const extension = fileURLToPath(new URL("../extension", import.meta.url));
const paths = process.argv.slice(2);
assert.ok(paths.length, "Pass one or more absolute paths to Chrome or Edge executables.");

await Promise.all(paths.map(async executablePath => {
  const browser = await chromium.launch({
    executablePath, headless: true, args: ["--enable-unsafe-extension-debugging"],
    ignoreDefaultArgs: ["--disable-extensions"]
  });
  try {
    const cdp = await browser.newBrowserCDPSession();
    const { id } = await cdp.send("Extensions.loadUnpacked", { path: extension });
    assert.match(id, /^[a-p]{32}$/);
    const { targetId } = await cdp.send("Target.createTarget", { url: "chrome-extension://" + id + "/settings/index.html" });
    const { targetInfo } = await cdp.send("Target.getTargetInfo", { targetId });
    assert.equal(targetInfo.type, "page");
    console.log("PASS unpacked installation (" + browser.version() + ") " + executablePath);
  } finally {
    await browser.close();
  }
}));
