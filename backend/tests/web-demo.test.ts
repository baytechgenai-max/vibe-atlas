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
import { exportHtml } from "../src/recap-export.ts";
import { buildRecap, parseClaudeTranscript, type Recap } from "../src/session-recap.ts";
import { reviewOf } from "../src/session-review.ts";

const ROOT = path.join(import.meta.dir, "..", "..");
const BUILD = path.join(ROOT, "infra", "scripts", "build-web-demo.mjs");
const UI = path.join(ROOT, "backend", "dist", "ui", "atlas.html");
const SNAPSHOT = path.join(ROOT, "data", "samples", "opencode.snapshot.json");
const DEMO = path.join(ROOT, "data", "samples", "opencode.demo.json");
const SESSION = path.join(ROOT, "infra", "web-demo", "session.json");

type Highlight = { path: string; kind: string; at: number; note?: string };
type Call = { tool: string; added?: number; removed?: number; command?: string; exit?: number; output?: string; pattern?: string; in?: string };
type Session = { loopMs: number; idleCaption?: string; view?: Record<string, string>; steps: { at: number; path: string; kind: string; call?: Call }[] };
interface Replay {
  validateSession(session: unknown, paths: string[]): string[];
  highlightsAt(session: Session, elapsedMs: number, startedAt: number): { highlights: Highlight[]; caption: string; loop: number };
  MAX_ACTIVE: number;
}
interface Transcript {
  validateCalls(session: unknown): string[];
  transcriptFromSession(session: Session, options: { cwd: string; start: number; id: string }): string;
  CALL_TOOLS: string[];
}
interface Leaks {
  findLocalPaths(text: string, extra?: string[]): string[];
}

const modulePath = (file: string) => path.join(ROOT, "infra", "web-demo", file);
const replay = (await import(modulePath("replay.mjs"))) as Replay;
const leaks = (await import(modulePath("leaks.mjs"))) as Leaks;
const transcript = (await import(modulePath("transcript.mjs"))) as Transcript;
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

describe("the replayed session's recap (transcript.mjs and the real recap code)", () => {
  const start = Date.parse("2026-09-10T09:00:00Z");
  const recapOf = (s: Session): Recap => {
    const text = transcript.transcriptFromSession(s, { cwd: "/opencode", start, id: "demo" });
    const recap = buildRecap(parseClaudeTranscript(text, "/opencode"), [path.resolve("/opencode")]);
    recap.review = reviewOf(recap);
    return recap;
  };

  test("every call in session.json is well formed, and the calls are the replay's tool calls", () => {
    expect(transcript.validateCalls(session)).toEqual([]);
    const calls = session.steps.filter((step) => step.call);
    expect(calls.length).toBeGreaterThanOrEqual(6);
    // A call only on a step that shows the agent acting (reading, editing, or a command's outcome).
    for (const step of calls) expect(["reading", "editing", "issue", "done"]).toContain(step.kind);
    for (const step of session.steps.filter((s) => s.kind === "editing")) expect(step.call?.tool).toBe("Edit");
  });

  test("validateCalls catches an unknown tool, an edit with no lines, a command with no exit code and no calls at all", () => {
    const one = (call: unknown) => transcript.validateCalls({ steps: [{ at: 0, path: "a.ts", kind: "reading", call }] });
    expect(one({ tool: "Write" })[0]).toContain("call.tool");
    expect(one({ tool: "Edit", added: 0, removed: 0 })[0]).toContain("Edit");
    expect(one({ tool: "Bash", command: "bun test" })[0]).toContain("exit code");
    expect(one({ tool: "Grep" })[0]).toContain("pattern");
    expect(transcript.validateCalls({ steps: [{ at: 0, path: "a.ts", kind: "reading" }] })[0]).toContain("no step carries a tool call");
  });

  test("the recap counts exactly the scripted calls: files, lines, reads, searches, commands", () => {
    const recap = recapOf(session);
    const calls = session.steps.flatMap((step) => (step.call ? [{ ...step.call, path: step.path }] : []));
    expect(recap.toolCalls).toBe(calls.length);
    const edits = calls.filter((c) => c.tool === "Edit");
    expect(recap.edited.map((f) => f.path).sort()).toEqual([...new Set(edits.map((c) => c.path))].sort());
    expect(recap.edited.reduce((n, f) => n + f.added, 0)).toBe(edits.reduce((n, c) => n + c.added!, 0));
    expect(recap.edited.reduce((n, f) => n + f.removed, 0)).toBe(edits.reduce((n, c) => n + c.removed!, 0));
    expect(recap.commands).toBe(calls.filter((c) => c.tool === "Bash").length);
    expect(recap.reads.searches).toBe(calls.filter((c) => c.tool === "Grep").length);
    expect(recap.outside).toEqual([]);
    // The story the replay tells: a test run fails, the agent fixes it, the last run passes.
    expect(recap.checks.map((c) => `${c.kind} ${c.outcome}`)).toEqual(["test fail", "test pass"]);
    const items = Object.fromEntries(recap.review!.items.map((i) => [i.id, i.status]));
    expect(items.tests).toBe("ok");
    expect(items["tests-with-code"]).toBe("look");
    expect(items.rework).toBe("note");
  });

  test("the recap follows the steps: a last test run that fails is a Look", () => {
    const failing = structuredClone(session);
    const last = [...failing.steps].reverse().find((step) => step.call?.tool === "Bash")!;
    last.call = { ...last.call!, exit: 1, output: " 41 pass\n 1 fail\n" };
    const items = Object.fromEntries(recapOf(failing).review!.items.map((i) => [i.id, i.status]));
    expect(items.tests).toBe("look");
  });

  test("the transcript holds no local path and no file content", () => {
    const text = transcript.transcriptFromSession(session, { cwd: "/opencode", start, id: "demo" });
    expect(leaks.findLocalPaths(text, [ROOT, os.homedir()])).toEqual([]);
    for (const line of text.trim().split("\n")) expect(() => JSON.parse(line)).not.toThrow();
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
    expect(html).toContain('id="demo-intro-close"');
    // Not on npm yet: the no-clone line (npm installs it from the repository itself) leads, the clone comes second.
    const noClone = "npx -y github:baytechgenai-max/vibe-atlas#main recap .";
    const getIt = /<p class="demo-intro-get">([\s\S]*?)<\/p>/.exec(html)?.[1] ?? "";
    expect(getIt).toMatch(/^<strong>Get it:<\/strong> no clone, Node 20\+: in your project, after an agent session, run\s*<code>npx -y github:baytechgenai-max\/vibe-atlas#main recap \.<\/code>/);
    expect(getIt).toContain('id="demo-intro-copy">Copy</button>');
    expect(getIt.indexOf(noClone)).toBeLessThan(getIt.indexOf('Or clone and build it: <a href="https://github.com/baytechgenai-max/vibe-atlas"'));
    expect(getIt).not.toMatch(/from source/);
    // The Copy buttons copy that line; the pill shows it too.
    expect(html).toContain(`writeText(${JSON.stringify(noClone)})`);
    expect(html).toContain(`<code class="demo-cmd">${noClone}</code>`);
    // Another GitHub repository gets its own line; a repository elsewhere gets the from-source link.
    const linked = build(path.join(scratch, "linked"), ["--repo-url", "https://github.com/example/vibe-atlas"]);
    expect(linked.status, linked.stderr).toBe(0);
    const linkedHtml = fs.readFileSync(path.join(scratch, "linked", "index.html"), "utf8");
    expect(linkedHtml).toContain("<code>npx -y github:example/vibe-atlas#main recap .</code>");
    expect(linkedHtml).toContain('Or clone and build it: <a href="https://github.com/example/vibe-atlas"');
    expect(linkedHtml).not.toContain("npx -y vibe-atlas");
    const elsewhere = build(path.join(scratch, "elsewhere"), ["--repo-url", "https://git.example.org/team/vibe-atlas"]);
    expect(elsewhere.status, elsewhere.stderr).toBe(0);
    const elsewhereHtml = fs.readFileSync(path.join(scratch, "elsewhere", "index.html"), "utf8");
    expect(elsewhereHtml).toMatch(/Run it from source \(Node 20\+\):\s*<a href="https:\/\/git\.example\.org\/team\/vibe-atlas"/);
    expect(elsewhereHtml).not.toContain("npx -y");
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

  test("shows the recap of the replayed session: the checklist is the very section `recap --export` writes", () => {
    const html = fs.readFileSync(path.join(out, "index.html"), "utf8");
    const panel = /<aside class="demo-recap" id="demo-recap"[^>]*>[\s\S]*?<\/aside>/.exec(html)?.[0] ?? "";
    expect(panel).toContain(" hidden>");
    // After the view and before the pill, outside the view's own markup.
    expect(html.indexOf('id="demo-recap"')).toBeGreaterThan(html.indexOf('id="app"'));
    expect(html.indexOf('id="demo-recap"')).toBeLessThan(html.indexOf('id="demo-pill"'));
    // The same recap, computed here from the same steps, exported as `recap --export` would.
    const demo = JSON.parse(fs.readFileSync(DEMO, "utf8")) as { source: { committed: string } };
    const start = Date.parse(`${demo.source.committed}T09:00:00Z`);
    const text = transcript.transcriptFromSession(session, { cwd: "/opencode", start, id: "0c0de000-demo-4000-8000-000000000000" });
    const recap = buildRecap(parseClaudeTranscript(text, "/opencode"), [path.resolve("/opencode")]);
    recap.review = reviewOf(recap);
    const exported = exportHtml(recap, null, { home: "/nonexistent-home", now: start });
    const checklist = /<section aria-labelledby="h-review">[\s\S]*?<\/section>/.exec(exported)![0];
    expect(checklist).toContain("<h2 id=\"h-review\">Before you trust it (");
    // Embedded under the recap's own h2, the export's section headings are h3s (same content).
    const nested = checklist.replace(/<(\/?)h2\b/g, "<$1h3");
    expect(panel).toContain(nested);
    expect((panel.match(/<li><span class="st st-/g) ?? []).length).toBe(recap.review.items.length);
    // What changed, by area, and the commands.
    for (const area of recap.areas) expect(panel).toContain(`<b>${area.area.split("/").pop()}/</b>`);
    for (const file of recap.edited) expect(panel).toContain(`<code>${file.path.split("/").slice(-2).join("/")}</code>`);
    expect((panel.match(/class="rc-check rc-(?:pass|fail|unknown)"/g) ?? []).length).toBe(recap.checks.length);
    expect(panel).toContain("Tests failed");
    expect(panel).toContain("Tests passed");
    // Reachable from the intro and the replay box, and opened by itself after the first loop.
    expect(html).toMatch(/id="demo-intro-recap" aria-controls="demo-recap"/);
    expect(html).toMatch(/id="demo-recap-open" aria-controls="demo-recap"/);
    const lastStep = session.steps[session.steps.length - 1]!.at;
    expect(html).toContain(`var RECAP_AT = ${Math.min(session.loopMs - 500, lastStep + 1500)};`);
    expect(leaks.findLocalPaths(panel, [ROOT, os.homedir()])).toEqual([]);
  });

  test("the recap's headings nest in order: its h2 title, then h3 sections only", () => {
    const html = fs.readFileSync(path.join(out, "index.html"), "utf8");
    const panel = /<aside class="demo-recap" id="demo-recap"[^>]*>[\s\S]*?<\/aside>/.exec(html)?.[0] ?? "";
    const levels = [...panel.matchAll(/<h([1-6])\b/g)].map((match) => Number(match[1]));
    // Title (h2), what changed by area (h3), the export's checklist (h3), look (h3).
    expect(levels.slice(0, 3)).toEqual([2, 3, 3]);
    expect(levels.every((level, i) => i === 0 || level === 3)).toBe(true);
    expect(panel).not.toMatch(/<h2(?! id="demo-recap-title")/);
  });

  test("the demo chrome announces and closes from the keyboard: live region, document Escape, focus hand-off", () => {
    const html = fs.readFileSync(path.join(out, "index.html"), "utf8");
    expect(html).toContain('id="demo-live" role="status" aria-live="polite"');
    // Escape closes the recap from anywhere, except while a view dialog is open on top of it.
    expect(html).toContain('if (document.querySelector("#settings-popover:not([hidden]), #panel:not([hidden])")) return;');
    expect(html).toMatch(/addEventListener\("keydown", function \(e\) \{\s*\n\s*if \(e\.key !== "Escape" \|\| !recap \|\| recap\.hidden\) return;/);
    // Closing the intro or the replay box hands focus to the map instead of <body>.
    expect(html).toMatch(/intro\.hidden = true;[\s\S]{0,200}focusMap\(\);/);
    expect(html).toMatch(/document\.getElementById\("demo-pill"\)\.hidden = true;\s*\n\s*focusMap\(\);/);
  });

  test("refuses a session whose calls cannot be recapped", () => {
    const bad = structuredClone(session);
    bad.steps.find((step) => step.call?.tool === "Edit")!.call = { tool: "Edit", added: -1, removed: 0 };
    const badSession = path.join(scratch, "bad.session.json");
    fs.writeFileSync(badSession, JSON.stringify(bad));
    const result = build(path.join(scratch, "bad3"), ["--session", badSession]);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("session calls");
    expect(fs.existsSync(path.join(scratch, "bad3", "index.html"))).toBe(false);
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
