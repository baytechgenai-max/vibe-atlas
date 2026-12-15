/**
 * The static web demo (`infra/scripts/build-web-demo.mjs`): the session fits the snapshot, the
 * replay behaves, and the built page is self-contained and publishes no local path. The page in
 * a browser is checked by `infra/scripts/web-demo-check.mjs`.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = path.join(import.meta.dir, "..", "..");
const BUILD = path.join(ROOT, "infra", "scripts", "build-web-demo.mjs");
const UI = path.join(ROOT, "backend", "dist", "ui", "atlas.html");
const SNAPSHOT = path.join(ROOT, "data", "samples", "opencode.snapshot.json");
const DEMO = path.join(ROOT, "data", "samples", "opencode.demo.json");
const SESSION = path.join(ROOT, "infra", "web-demo", "session.json");

type Highlight = { path: string; kind: string; at: number; note?: string };
type Session = { loopMs: number; idleCaption?: string; view?: Record<string, string>; steps: { at: number; path: string; kind: string }[] };
interface Replay {
  validateSession(session: unknown, paths: string[]): string[];
  highlightsAt(session: Session, elapsedMs: number, startedAt: number): { highlights: Highlight[]; caption: string; loop: number };
  MAX_ACTIVE: number;
}
interface Leaks {
  findLocalPaths(text: string, extra?: string[]): string[];
}

const modulePath = (file: string) => path.join(ROOT, "infra", "web-demo", file);
const replay = (await import(modulePath("replay.mjs"))) as Replay;
const leaks = (await import(modulePath("leaks.mjs"))) as Leaks;
const session = JSON.parse(fs.readFileSync(SESSION, "utf8")) as Session;
const snapshot = JSON.parse(fs.readFileSync(SNAPSHOT, "utf8")) as { root: string; totals: { dirty: number }; files: [string, number, number, number, number, number, number][] };

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-web-demo-test-"));
afterAll(() => fs.rmSync(scratch, { recursive: true, force: true }));

function build(out: string, extra: string[] = []) {
  return spawnSync(process.execPath, [BUILD, "--out", out, ...extra], { cwd: ROOT, encoding: "utf8" });
}

describe("web demo data", () => {
  test("the snapshot is a public repository's map with no local state", () => {
    expect(snapshot.root).toBe("opencode");
    expect(snapshot.totals.dirty).toBe(0);
    expect(snapshot.files.some((file) => file[6] & 1)).toBe(false);
    expect(snapshot.files.every((file) => !file[0].startsWith("/"))).toBe(true);
    expect(leaks.findLocalPaths(fs.readFileSync(SNAPSHOT, "utf8"))).toEqual([]);
    expect(leaks.findLocalPaths(fs.readFileSync(DEMO, "utf8"))).toEqual([]);
  });

  test("the session fits the snapshot and never pulses more files than the view animates", () => {
    expect(replay.validateSession(session, snapshot.files.map((file) => file[0]))).toEqual([]);
  });

  test("validateSession catches a missing file, a bad kind, disorder and a crowded moment", () => {
    const paths = ["a.ts", ...Array.from({ length: 9 }, (_, i) => `f${i}.ts`)];
    expect(replay.validateSession({ loopMs: 20000, steps: [{ at: 0, path: "nope.ts", kind: "reading" }] }, paths)[0]).toContain("not in the snapshot");
    expect(replay.validateSession({ loopMs: 20000, steps: [{ at: 0, path: "a.ts", kind: "writing" }] }, paths)[0]).toContain("unknown kind");
    expect(
      replay.validateSession({ loopMs: 20000, steps: [{ at: 5, path: "a.ts", kind: "done" }, { at: 1, path: "a.ts", kind: "done" }] }, paths)[0],
    ).toContain("time order");
    const crowded = { loopMs: 20000, steps: paths.slice(1).map((p, i) => ({ at: i, path: p, kind: "editing" })) };
    expect(replay.validateSession(crowded, paths).join(" ")).toContain("pulse at once");
    expect(replay.validateSession({ loopMs: 60000, steps: [{ at: 0, path: "a.ts", kind: "done" }] }, paths)[0]).toContain("outside");
  });
});

describe("replay", () => {
  const start = 1_000_000;
  test("each file shows its latest step, newest last", () => {
    const at = session.steps[5]!.at; // compaction.ts turns from reading to editing
    const { highlights } = replay.highlightsAt(session, at, start);
    const compaction = highlights.find((h) => h.path.endsWith("session/compaction.ts"));
    expect(compaction?.kind).toBe("editing");
    expect(compaction?.at).toBe(start + at);
    expect(highlights.filter((h) => h.path === compaction?.path)).toHaveLength(1);
  });

  test("a loop ends cleared and starts again with newer timestamps", () => {
    const end = replay.highlightsAt(session, session.loopMs - 1, start);
    expect(end.highlights.length).toBeGreaterThan(0);
    const restart = replay.highlightsAt(session, session.loopMs, start);
    expect(restart.highlights).toEqual([]);
    expect(restart.loop).toBe(1);
    expect(restart.caption).toBe(session.idleCaption ?? "");
    const again = replay.highlightsAt(session, session.loopMs + session.steps[0]!.at, start);
    expect(again.highlights[0]!.at).toBe(start + session.loopMs + session.steps[0]!.at);
  });

  test("every moment is within the view's pulse cap", () => {
    for (let t = 0; t < session.loopMs; t += 250) {
      const active = replay.highlightsAt(session, t, start).highlights.filter((h) => h.kind === "reading" || h.kind === "editing");
      expect(active.length).toBeLessThanOrEqual(replay.MAX_ACTIVE);
    }
  });
});

describe("leak finder", () => {
  test("flags absolute local paths, not repository-relative ones", () => {
    expect(leaks.findLocalPaths(`{"root":"/Users/someone/src/app"}`)).toEqual(["/Users/someone/src/app"]);
    expect(leaks.findLocalPaths("cd /home/dev/project && ls")).toEqual(["/home/dev/project"]);
    expect(leaks.findLocalPaths("at /var/folders/xy/T/atlas-1/x.ts")).toHaveLength(1);
    expect(leaks.findLocalPaths("C:\\Users\\dev\\repo")).toHaveLength(1);
    expect(leaks.findLocalPaths("packages/app/src/pages/home/home.tsx src/tmp/x.ts")).toEqual([]);
    expect(leaks.findLocalPaths("plain text", ["secret-dir"])).toEqual([]);
    expect(leaks.findLocalPaths("in secret-dir now", ["secret-dir"])).toEqual(["secret-dir"]);
  });
});

describe.skipIf(!fs.existsSync(UI))("built page (needs `bun run build`)", () => {
  const out = path.join(scratch, "site");
  const result = build(out);

  test("builds index.html and _headers, nothing else", () => {
    expect(result.status, result.stderr).toBe(0);
    expect(fs.readdirSync(out).sort()).toEqual(["_headers", "index.html"]);
  });

  test("is self-contained: the CSP forbids network access and nothing loads from elsewhere", () => {
    const html = fs.readFileSync(path.join(out, "index.html"), "utf8");
    const headers = fs.readFileSync(path.join(out, "_headers"), "utf8");
    expect(headers).toContain("connect-src 'none'");
    expect(headers).toContain("default-src 'none'");
    expect(html).not.toMatch(/<(?:script|link|img|iframe|source|video|audio)\b[^>]*\b(?:src|href)=["']?(?:https?:)?\/\//i);
    expect(html).not.toMatch(/@import|url\(\s*["']?https?:/i);
    // Links a visitor may click are fine; everything else must be inline.
    for (const match of html.matchAll(/\bhref="(https?:[^"]+)"/g)) expect(match[1]).toMatch(/^https:\/\/github\.com\//);
  });

  test("publishes no local path", () => {
    for (const file of fs.readdirSync(out)) {
      const text = fs.readFileSync(path.join(out, file), "utf8");
      expect(text.includes("/Users/")).toBe(false);
      expect(leaks.findLocalPaths(text, [ROOT, os.homedir()])).toEqual([]);
    }
  });

  test("runs the real built view, unmodified", () => {
    const html = fs.readFileSync(path.join(out, "index.html"), "utf8");
    const ui = fs.readFileSync(UI, "utf8");
    const bundle = /<script type="module"[^>]*>[\s\S]*?<\/script>/.exec(ui)![0];
    expect(html.includes(bundle)).toBe(true);
    const data = JSON.parse(/<script type="application\/json" id="atlas-demo-data">([\s\S]*?)<\/script>/.exec(html)![1]!) as {
      snapshot: { root: string; files: unknown[] };
      session: Session;
    };
    expect(data.snapshot.root).toBe("opencode");
    expect(data.snapshot.files.length).toBe(snapshot.files.length);
    expect(data.session.steps.length).toBe(session.steps.length);
  });

  test("opens with an intro that says what the page is and how to get the tool, before the view", () => {
    const html = fs.readFileSync(path.join(out, "index.html"), "utf8");
    const intro = html.indexOf('id="demo-intro"');
    expect(intro).toBeGreaterThan(html.indexOf("<body>"));
    expect(intro).toBeLessThan(html.indexOf('id="app"'));
    expect(html).toContain("Watch your AI agent work on a live map of your codebase.");
    expect(html).toContain("This is a scripted agent session on");
    expect(html).toMatch(/Get it:<\/strong> not on npm yet/);
    expect(html).toContain('id="demo-intro-close"');
    const linked = build(path.join(scratch, "linked"), ["--repo-url", "https://github.com/example/vibe-atlas"]);
    expect(linked.status, linked.stderr).toBe(0);
    const linkedHtml = fs.readFileSync(path.join(scratch, "linked", "index.html"), "utf8");
    expect(linkedHtml).toMatch(/Run it from source \(Node 20\+\):\s*<a href="https:\/\/github\.com\/example\/vibe-atlas"/);
    expect(linkedHtml).not.toContain("npx -y vibe-atlas");
  });

  test("does not tell visitors to npx a package that is not published (unless --npm-published)", () => {
    const html = fs.readFileSync(path.join(out, "index.html"), "utf8");
    expect(html).not.toContain("npx -y vibe-atlas");
    const published = build(path.join(scratch, "published"), ["--npm-published"]);
    expect(published.status, published.stderr).toBe(0);
    const publishedHtml = fs.readFileSync(path.join(scratch, "published", "index.html"), "utf8");
    expect(publishedHtml).toContain("npx -y vibe-atlas open .");
    expect(publishedHtml).toMatch(/Get it:<\/strong> in your project, run <code>npx -y vibe-atlas open \.<\/code>/);
  });

  test("refuses to publish a planted local path (snapshot root or preview text)", () => {
    const badSnapshot = path.join(scratch, "bad.snapshot.json");
    fs.writeFileSync(badSnapshot, JSON.stringify({ ...snapshot, root: "/Users/someone/opencode" }));
    const rootLeak = build(path.join(scratch, "bad1"), ["--snapshot", badSnapshot]);
    expect(rootLeak.status).not.toBe(0);
    expect(fs.existsSync(path.join(scratch, "bad1", "index.html"))).toBe(false);

    const demo = JSON.parse(fs.readFileSync(DEMO, "utf8")) as { previews: Record<string, { lines: string[] }> };
    const first = Object.keys(demo.previews)[0]!;
    demo.previews[first]!.lines[0] = "// built on /Users/someone/work/opencode";
    const badDemo = path.join(scratch, "bad.demo.json");
    fs.writeFileSync(badDemo, JSON.stringify(demo));
    const previewLeak = build(path.join(scratch, "bad2"), ["--demo", badDemo]);
    expect(previewLeak.status).not.toBe(0);
    expect(previewLeak.stderr).toContain("local path");
    expect(fs.existsSync(path.join(scratch, "bad2", "index.html"))).toBe(false);
  });
});
