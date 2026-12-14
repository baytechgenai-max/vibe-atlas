/**
 * Records the browser companion to a video while a real agent works in the mapped folder: the
 * input for the README hero clip (docs/launch/demo-clip.md, "How the current clip was made").
 *
 *   node backend/dist/index.js open <repo> --companion-port 4391   # prints the link
 *   PLAYWRIGHT_CORE=/path/to/node_modules/playwright-core \
 *     node infra/scripts/record-clip.mjs "<link>&theme=dark&color=churn" /tmp/clip [maxSeconds]
 *   # ...let the agent work in <repo>; then: touch /tmp/clip/STOP
 *   sh infra/scripts/cut-clip.sh /tmp/clip/session.webm docs/assets <start> <edits-start> <edits-end>
 *
 * Headless Chrome (the installed one, channel "chrome") with its own throwaway profile, 1280×720,
 * Playwright's recordVideo. It writes <out>/t0.txt (the recording's start, Unix seconds), so the
 * cut points can be read from the edited files' modification times:
 *   stat -f %Fm <file>   (macOS)  minus t0  =  second of the recording.
 * It stops at <out>/STOP or after maxSeconds (default 600), then saves <out>/session.webm.
 * playwright-core is not a dependency of this repository: point PLAYWRIGHT_CORE at any copy.
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const [url, outDir, maxSeconds = "600"] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: node record-clip.mjs <companion link> <out dir> [max seconds]");
  process.exit(2);
}
const where = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(where ? pathToFileURL(path.join(where, "index.mjs")).href : "playwright-core");

fs.mkdirSync(outDir, { recursive: true });
fs.rmSync(path.join(outDir, "STOP"), { force: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const context = await browser.newContext({
  viewport: { width: 1280, height: 720 },
  recordVideo: { dir: outDir, size: { width: 1280, height: 720 } },
  colorScheme: "dark",
});
const page = await context.newPage();
const t0 = Date.now();
fs.writeFileSync(path.join(outDir, "t0.txt"), String(t0 / 1000));
await page.goto(url);
await page.waitForSelector("#message", { state: "hidden", timeout: 30_000 }).catch(() => {});
console.log(`map ready at ${((Date.now() - t0) / 1000).toFixed(1)} s; recording until ${path.join(outDir, "STOP")} exists`);

const stopAt = t0 + Number(maxSeconds) * 1000;
while (Date.now() < stopAt && !fs.existsSync(path.join(outDir, "STOP"))) await page.waitForTimeout(250);

const video = page.video();
await page.close();
await video.saveAs(path.join(outDir, "session.webm"));
await video.delete();
console.log(`saved ${path.join(outDir, "session.webm")} after ${((Date.now() - t0) / 1000).toFixed(1)} s`);
// Closing can hang on a loaded machine; the video is already saved, so do not wait for long.
await Promise.race([context.close().then(() => browser.close()), new Promise((resolve) => setTimeout(resolve, 15_000))]);
process.exit(0);
