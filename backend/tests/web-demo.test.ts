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
import { noGitCommandChanges } from "../src/command-changes.ts";
import { exportHtml } from "../src/recap-export.ts";
import { buildCompareSide, buildSessionsComparison, compareSessionsText, compareSides, type SessionsComparison } from "../src/session-compare.ts";
import { buildRecap, parseClaudeTranscript, type Recap } from "../src/session-recap.ts";
import { reviewOf } from "../src/session-review.ts";

const ROOT = path.join(import.meta.dir, "..", "..");
const BUILD = path.join(ROOT, "infra", "scripts", "build-web-demo.mjs");
const UI = path.join(ROOT, "backend", "dist", "ui", "atlas.html");
const SNAPSHOT = path.join(ROOT, "data", "samples", "opencode.snapshot.json");
const DEMO = path.join(ROOT, "data", "samples", "opencode.demo.json");
const SESSION = path.join(ROOT, "infra", "web-demo", "session.json");
const COMPARE = path.join(ROOT, "infra", "web-demo", "compare.json");

type Highlight = { path: string; kind: string; at: number; note?: string };
type Call = { tool: string; added?: number; removed?: number; command?: string; exit?: number; output?: string; pattern?: string; in?: string };
type Session = { id?: string; loopMs: number; idleCaption?: string; view?: Record<string, string>; steps: { at: number; path: string; kind: string; note?: string; caption?: string; call?: Call }[] };
interface Replay {
  validateSession(session: unknown, paths: string[]): string[];
  validateCompareSteps(session: unknown, paths: string[]): string[];
  highlightsAt(session: Session, elapsedMs: number, startedAt: number): { highlights: Highlight[]; caption: string; loop: number; step: number };
  momentsOf(session: Session): { at: number; steps: number[]; caption: string }[];
  momentAt(moments: { at: number }[], elapsedMs: number): number;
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
const compareSession = JSON.parse(fs.readFileSync(COMPARE, "utf8")) as Session;
const snapshot = JSON.parse(fs.readFileSync(SNAPSHOT, "utf8")) as { root: string; totals: { dirty: number }; files: [string, number, number, number, number, number, number][] };
const demoSource = (JSON.parse(fs.readFileSync(DEMO, "utf8")) as { source: { committed: string } }).source;
/** The replayed session's transcript id (build-web-demo.mjs): its first 8 characters are what the comparison prints. */
const RECAP_ID = "0c0de000-demo-4000-8000-000000000000";
/** The scripted sessions' start: 09:00 local time on the day the snapshot was committed; A ran 15 minutes earlier. */
const [year, month, day] = demoSource.committed.split("-").map(Number);
const recapStart = new Date(year!, month! - 1, day!, 9, 0, 0, 0).getTime();
/** The comparison the build computes: the real compare code on A (compare.json) and B (session.json), no git. */
function comparison(): SessionsComparison {
  const side = (s: Session, id: string, start: number) => {
    const text = transcript.transcriptFromSession(s, { cwd: "/opencode", start, id });
    const parsed = parseClaudeTranscript(text, "/opencode");
    const recap = buildRecap(parsed, [path.resolve("/opencode")]);
    noGitCommandChanges(recap);
    return buildCompareSide(parsed, recap, undefined, "/opencode");
  };
  return buildSessionsComparison(compareSides(side(compareSession, compareSession.id!, recapStart - 15 * 60_000), side(session, RECAP_ID, recapStart)));
}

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

describe("stepping through the session (momentsOf, momentAt)", () => {
  type Step = { at: number; path: string; kind: string; note?: string; caption?: string };
  const stepSession = (steps: Step[], idleCaption = "Idle") => ({ loopMs: 22000, idleCaption, steps });

  test("the session's 16 steps fold into 12 moments: steps at the same time are one moment, with the caption shown after them", () => {
    const moments = replay.momentsOf(session);
    expect(moments.map((m) => m.at)).toEqual([300, 1800, 3300, 4800, 6300, 7800, 9300, 10800, 12300, 13800, 15300, 16800]);
    expect(moments).toHaveLength(12);
    // Every step is in exactly one moment, in order.
    expect(moments.flatMap((m) => m.steps)).toEqual(session.steps.map((_, i) => i));
    // prompt.ts turning done and compaction.ts starting an edit share 6300 ms: one moment, the edit's caption.
    expect(moments[4]!.steps).toEqual([4, 5]);
    expect(moments[4]!.caption).toBe("Edit  src/session/compaction.ts");
    expect(moments[8]!.caption).toBe("Bash  bun test test/session  →  1 failing");
    expect(moments[11]!.caption).toContain("Done: 3 files edited, tests pass.");
    // Each moment's caption is the caption highlightsAt shows at that moment.
    for (const m of moments) expect(m.caption).toBe(replay.highlightsAt(session, m.at, 0).caption);
    // Every moment changes the map: no two moments show the same highlights.
    const states = moments.map((m) => JSON.stringify(replay.highlightsAt(session, m.at, 0).highlights.map((h) => [h.path, h.kind, h.note])));
    expect(new Set(states).size).toBe(moments.length);
  });

  test("momentsOf: a step without a caption keeps the one before; the first falls back to the idle caption", () => {
    const moments = replay.momentsOf(
      stepSession([
        { at: 100, path: "a.ts", kind: "done", note: "Read" },
        { at: 200, path: "b.ts", kind: "reading", note: "Read b" },
        { at: 200, path: "b.ts", kind: "editing", note: "Edit b", caption: "Edit  b.ts" },
        { at: 300, path: "b.ts", kind: "done", note: "Edited" },
        { at: 400, path: "c.ts", kind: "planned", caption: "Plan  c" },
        { at: 400, path: "c.ts", kind: "editing", note: "Edit c" },
      ]),
    );
    expect(moments).toEqual([
      { at: 100, steps: [0], caption: "Idle" },
      { at: 200, steps: [1, 2], caption: "Edit  b.ts" },
      { at: 300, steps: [3], caption: "Edit  b.ts" },
      { at: 400, steps: [4, 5], caption: "Plan  c" },
    ]);
  });

  test("momentAt: the moment showing at a time, -1 before the first", () => {
    const moments = replay.momentsOf(session);
    expect(replay.momentAt(moments, 0)).toBe(-1);
    expect(replay.momentAt(moments, 299)).toBe(-1);
    expect(replay.momentAt(moments, 300)).toBe(0);
    expect(replay.momentAt(moments, 6299)).toBe(3);
    expect(replay.momentAt(moments, 6300)).toBe(4);
    expect(replay.momentAt(moments, 16800)).toBe(11);
    expect(replay.momentAt(moments, session.loopMs - 1)).toBe(11);
    expect(replay.momentAt(moments, session.loopMs + 500)).toBe(11);
    expect(replay.momentAt([], 1000)).toBe(-1);
    // At every moment the index matches the step highlightsAt reports as the latest one applied.
    for (const [i, m] of moments.entries()) {
      const { step } = replay.highlightsAt(session, m.at, 0);
      expect(m.steps).toContain(step);
      expect(replay.momentAt(moments, m.at)).toBe(i);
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

describe("the comparison with an earlier scripted attempt (compare.json and the real compare code)", () => {
  const cmp = comparison();

  test("compare.json is a session on the snapshot with recappable calls and id of its own", () => {
    expect(replay.validateCompareSteps(compareSession, snapshot.files.map((file) => file[0]))).toEqual([]);
    expect(transcript.validateCalls(compareSession)).toEqual([]);
    // Both ids are printed by their first 8 characters: A and B must be told apart.
    expect(compareSession.id).not.toBe(RECAP_ID);
    expect(compareSession.id!.slice(0, 8)).not.toBe(RECAP_ID.slice(0, 8));
    expect(leaks.findLocalPaths(fs.readFileSync(COMPARE, "utf8"))).toEqual([]);
  });

  test("validateCompareSteps catches a missing file, disorder, a bad id and no steps", () => {
    const paths = ["a.ts", "b.ts"];
    expect(replay.validateCompareSteps({ id: "abcdef12-demo", steps: [{ at: 0, path: "nope.ts" }] }, paths)[0]).toContain("not in the snapshot");
    expect(replay.validateCompareSteps({ id: "abcdef12-demo", steps: [{ at: 5, path: "a.ts" }, { at: 1, path: "b.ts" }] }, paths)[0]).toContain("time order");
    expect(replay.validateCompareSteps({ id: "short", steps: [{ at: 0, path: "a.ts" }] }, paths)[0]).toContain("id");
    expect(replay.validateCompareSteps({ id: "abcdef12-demo", steps: [] }, paths)[0]).toContain("no steps");
    expect(replay.validateCompareSteps({ id: "abcdef12-demo", steps: [{ at: -1, path: "a.ts" }] }, paths)[0]).toContain("bad time");
  });

  test("A and B differ and overlap as the script tells it: two files vs three, compaction.ts in both, B follows A", () => {
    expect(cmp.a.id).toBe(compareSession.id!);
    expect(cmp.b.id).toBe(RECAP_ID);
    expect(cmp.diff.files.onlyA).toEqual(["packages/opencode/src/session/prompt.ts"]);
    expect(cmp.diff.files.onlyB).toEqual(["packages/opencode/src/config/config.ts", "packages/opencode/src/session/message-v2.ts"]);
    expect(cmp.diff.files.both).toEqual(["packages/opencode/src/session/compaction.ts"]);
    expect(cmp.diff.sameAgent).toBe(true);
    expect(cmp.diff.continuation).toBe(true);
    expect(cmp.diff.later).toBe("b");
    expect(cmp.overlaps.filesEdited).toEqual(["packages/opencode/src/session/compaction.ts"]);
    expect(cmp.overlaps.commands).toEqual(["cd packages/opencode && bun test test/session"]);
    // A ran 15 minutes before B.
    expect(cmp.overlaps.timeMs).toBe(0);
    // The demo folder is no git repository: files changed by commands are not counted, as on any folder without git.
    expect(cmp.a.byCommandsNote).toContain("not a git repository");
    expect(cmp.b.byCommandsNote).toContain("not a git repository");
  });

  test("the printed times are local clock times (the same text wherever the page is built)", () => {
    const text = compareSessionsText(cmp, "opencode", { maxItems: 25 });
    expect(text).toStartWith("Comparing A and B in opencode.\n");
    expect(text).toContain("A  Claude Code session 5e3c1a90");
    expect(text).toContain("B  Claude Code session 0c0de000");
    expect(text).toContain("time               2026-09-10 08:45–08:46 (1 min)");
    expect(text).toContain("time               2026-09-10 09:00–09:00 (15 s)");
    expect(text).toContain("continuation: yes (same agent and same folder; B follows A)");
    expect(text).toContain("time: none (the sessions' times do not overlap)");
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
    // Escape closes the open panel (the recap or the comparison) from anywhere, except while a view dialog is open on top of it.
    expect(html).toContain('if (!open || document.querySelector("#settings-popover:not([hidden]), #panel:not([hidden])")) return;');
    expect(html).toMatch(/addEventListener\("keydown", function \(e\) \{\s*\n\s*if \(e\.key !== "Escape"\) return;\s*\n\s*var open = panels\.filter\(function \(p\) \{ return p\.el && !p\.el\.hidden; \}\)\[0\];/);
    // Closing the intro or the replay box hands focus to the map instead of <body>.
    expect(html).toMatch(/intro\.hidden = true;[\s\S]{0,200}focusMap\(\);/);
    expect(html).toMatch(/document\.getElementById\("demo-pill"\)\.hidden = true;\s*\n\s*focusMap\(\);/);
  });

  test("the replay box steps through the session's 12 moments: a named group, Prev, Pause/Play, Next and the label", () => {
    const html = fs.readFileSync(path.join(out, "index.html"), "utf8");
    const start = html.indexOf('<div class="demo-pill" id="demo-pill"');
    const pill = html.slice(start, html.indexOf("</body>", start));
    expect(start).toBeGreaterThan(html.indexOf('id="demo-compare"'));
    // The stepper sits in the replay box, between the replay row and the command row.
    const steps = pill.indexOf('<div class="demo-row demo-steps" id="demo-steps" role="group" aria-label="Step through the session">');
    const own = pill.indexOf('<div class="demo-row demo-own">');
    expect(steps).toBeGreaterThan(0);
    expect(own).toBeGreaterThan(steps);
    expect(steps).toBeLessThan(pill.indexOf('id="demo-step-prev"'));
    expect(pill.indexOf('id="demo-step-next"')).toBeLessThan(own);
    // Three plain buttons with names, the first and last saying whether they can move (aria-disabled:
    // still focusable, so focus never drops to the body at an end).
    expect(pill).toContain('<button type="button" class="demo-step-btn" id="demo-step-prev" aria-label="Previous moment" aria-disabled="true">Previous</button>');
    expect(pill).toContain('<button type="button" class="demo-step-btn" id="demo-step-play" aria-label="Pause the replay">Pause</button>');
    expect(pill).toContain('<button type="button" class="demo-step-btn" id="demo-step-next" aria-label="Next moment" aria-disabled="false">Next</button>');
    // The label: quiet (the live region announces instead), and the first moment, rendered at build time.
    expect(pill).toContain('<span class="demo-step-label" id="demo-step-label" aria-live="off" title="Moment 1 of 12 · 0:00.3 · Read src/session/prompt.ts">Moment 1 of 12 · 0:00.3 · Read src/session/prompt.ts</span>');
    // No heading is added by the stepper (the page stays h1 → h2 panels → h3 sections).
    expect(pill).not.toMatch(/<h[1-6]\b/);
    expect(leaks.findLocalPaths(pill, [ROOT, os.homedir()])).toEqual([]);
    // Phone CSS: the stepper row stays when the command row is hidden, its buttons are 44 px, its label wraps.
    expect(html).toContain(".demo-pill .demo-recap-btn, .demo-pill .demo-close, .demo-pill .demo-step-btn { min-height: 44px; min-width: 44px; }");
    expect(html).toContain(".demo-row.demo-steps { display: flex; }");
    expect(html).toContain(".demo-step-label { flex-basis: 100%; padding-bottom: 6px; }");
    // The arrows are CSS, so the buttons' text ("Previous" / "Next") is part of their names ("Previous moment" / "Next moment").
    expect(html).toContain(".demo-pill #demo-step-prev::before { content: \"\\25C0\\00a0\"; }");
    expect(html).toContain(".demo-pill #demo-step-next::after { content: \"\\00a0\\25B6\"; }");
  });

  test("the stepper pauses the replay at a moment: the map, caption, live region and recap follow the visitor", () => {
    const html = fs.readFileSync(path.join(out, "index.html"), "utf8");
    // The moments come from the session (replay.mjs, inlined), not from a count written here.
    expect(html).toContain("function momentsOf(session) {");
    expect(html).toContain("var moments = momentsOf(data.session);");
    expect(html).toContain("window.__atlasDemo = { served: 0, highlights: 0, caption: \"\", paused: false, moment: 0 };");
    // While paused the shim answers from the frozen moment; while live it answers from the clock.
    expect(html).toContain("if (paused) return highlightsAt(data.session, seekMs, startedAt);");
    expect(html).toMatch(/function freeze\(i\) \{\s*\n\s*i = Math\.max\(-1, Math\.min\(moments\.length - 1, i\)\);\s*\n\s*paused = true;/);
    expect(html).toContain('var now = highlightsAt(data.session, seekMs, startedAt);');
    expect(html).toContain("show(now.caption);");
    expect(html).toMatch(/function resumeReplay\(\) \{\s*\n\s*if \(!paused\) return;\s*\n\s*t0 = performance\.now\(\) - seekMs;/);
    // Stepping pauses; the live region says which moment; the ends stop; Play resumes.
    expect(html).toContain('say("Paused at " + momentWords(frozenAt) + ".");');
    expect(html).toContain('say("Replay resumed.");');
    expect(html).toContain('var name = paused ? "Play the replay" : "Pause the replay";');
    expect(html).toContain('stepPrev.setAttribute("aria-disabled", paused && i <= 0 ? "true" : "false");');
    expect(html).toContain('stepNext.setAttribute("aria-disabled", paused && i >= moments.length - 1 ? "true" : "false");');
    // Keyboard: arrows and Home/End while focus is in the group; the buttons keep their own Enter/Space.
    expect(html).toMatch(/stepper\.addEventListener\("keydown", function \(e\) \{\s*\n\s*if \(e\.altKey \|\| e\.ctrlKey \|\| e\.metaKey\) return;\s*\n\s*if \(e\.key === "ArrowLeft"\) \{ e\.preventDefault\(\); stepBy\(-1\); \}/);
    expect(html).toContain('else if (e.key === "ArrowRight") { e.preventDefault(); stepBy(1); }');
    expect(html).toContain('else if (e.key === "Home") { e.preventDefault(); stepToMoment(0); }');
    expect(html).toContain('else if (e.key === "End") { e.preventDefault(); stepToMoment(moments.length - 1); }');
    // The view's poller eases when highlights hold still: a step nudges it (a real click or key does too).
    expect(html).toContain('document.dispatchEvent(new Event("pointermove"));');
    // The recap does not open by itself over a visitor who is stepping; ?moment=N opens paused; ?replay=off hides the stepper.
    expect(html).toContain('if (!paused && recap && recap.hidden && panels[1].el.hidden && window.__atlasDemo.recap === "closed") { setPanel(panels[0], true, "auto"); say(panels[0].opened); }');
    expect(html).toContain('var momentParam = params.get("moment");');
    expect(html).toContain('if (!off && stepper && momentParam !== null && /^\\d+$/.test(momentParam)) {');
    expect(html).toContain("if (wanted >= 1 && wanted <= moments.length) stepToMoment(wanted - 1);");
    expect(html).toMatch(/\} else if \(stepper\) \{\s*\n\s*stepper\.hidden = true;\s*\n\s*\}/);
    // The label format the checks pin: Moment N of M · m:ss.t · caption (whitespace collapsed).
    expect(html).toContain('return "Moment " + (i + 1) + " of " + moments.length + " · " + stepClock(moments[i].at) + " · " + flatText(moments[i].caption);');
    expect(html).toContain('return "moment " + (i + 1) + " of " + moments.length + ", " + stepClock(moments[i].at) + ": " + flatText(moments[i].caption).replace(/\\.+$/, "");');
    expect(html).toContain("function flatText(text) { return String(text || \"\").replace(/\\s+/g, \" \").trim(); }");
  });

  test("the stepper's first label falls back to the idle caption and its count is the session's moments", () => {
    const custom = structuredClone(session);
    delete custom.steps[0]!.caption;
    const file = path.join(scratch, "captionless.session.json");
    fs.writeFileSync(file, JSON.stringify(custom));
    const result = build(path.join(scratch, "captionless"), ["--session", file]);
    expect(result.status, result.stderr).toBe(0);
    const html = fs.readFileSync(path.join(scratch, "captionless", "index.html"), "utf8");
    const moments = replay.momentsOf(custom);
    expect(moments[0]!.caption).toBe(session.idleCaption ?? "");
    expect(moments.length).toBe(12);
    const idle = (session.idleCaption ?? "").replace(/\s+/g, " ").trim().replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    expect(html).toContain(`<span class="demo-step-label" id="demo-step-label" aria-live="off" title="Moment 1 of ${moments.length} · 0:00.3 · ${idle}">Moment 1 of ${moments.length} · 0:00.3 · ${idle}</span>`);
  });

  test("the stepper's moments, labels and deep-link guards hold for every moment", () => {
    const html = fs.readFileSync(path.join(out, "index.html"), "utf8");
    const moments = replay.momentsOf(session);
    expect(moments.length).toBe(12);
    // Every moment has a label "Moment N of 12 · m:ss.t · caption" and live wording "moment N of 12,
    // m:ss.t: caption." with whitespace collapsed and no doubled full stop.
    for (const [i, m] of moments.entries()) {
      const caption = String(m.caption ?? "").replace(/\s+/g, " ").trim();
      expect(caption.length, `moment ${i + 1}`).toBeGreaterThan(0);
      const tenths = Math.round(m.at / 100);
      const clock = `${Math.floor(tenths / 600)}:${String(Math.floor(tenths / 10) % 60).padStart(2, "0")}.${tenths % 10}`;
      expect(clock, `moment ${i + 1} clock`).toMatch(/^\d+:\d\d\.\d$/);
      const words = caption.replace(/\.+$/, "");
      expect(`Moment ${i + 1} of ${moments.length} · ${clock} · ${caption}`).not.toMatch(/\s{2,}|·\s*·/);
      expect(`Paused at moment ${i + 1} of ${moments.length}, ${clock}: ${words}.`).not.toMatch(/\s{2,}|\.\.$/);
    }
    // The ends stop through aria-disabled (not the disabled attribute: the button stays focusable) and
    // only while paused, so a visitor watching the end of a live loop can still press Next.
    expect(html).toContain('if (stepPrev) stepPrev.setAttribute("aria-disabled", paused && i <= 0 ? "true" : "false");');
    expect(html).toContain('if (stepNext) stepNext.setAttribute("aria-disabled", paused && i >= moments.length - 1 ? "true" : "false");');
    expect(html).not.toMatch(/<button[^>]*\sdisabled(?=[\s>])/);
    expect(html).not.toMatch(/step(Prev|Next)\.disabled\s*=/);
    // A modified arrow (Alt+ArrowLeft is the view's "go up a folder") is left to the view.
    expect(html).toContain('if (e.altKey || e.ctrlKey || e.metaKey) return;');
    // ?moment=N accepts only a whole number within the moments: 0, 99, abc and 1.5 are ignored.
    expect(html).toContain('if (!off && stepper && momentParam !== null && /^\\d+$/.test(momentParam)) {');
    expect(html).toContain("if (wanted >= 1 && wanted <= moments.length) stepToMoment(wanted - 1);");
    // ?replay=off hides the stepper even though .demo-row is flex.
    expect(html).toContain(".demo-row.demo-steps[hidden] { display: none; }");
    for (const id of ["demo-step-prev", "demo-step-play", "demo-step-next"]) expect(html).toContain(`<button type="button" class="demo-step-btn" id="${id}"`);
  });

  test("shows the comparison of the replayed session with an earlier attempt: the very text compare_sessions prints", () => {
    const html = fs.readFileSync(path.join(out, "index.html"), "utf8");
    const panel = /<aside class="demo-recap demo-compare" id="demo-compare"[^>]*>[\s\S]*?<\/aside>/.exec(html)?.[0] ?? "";
    expect(panel).toContain(" role=\"region\" aria-labelledby=\"demo-compare-title\" hidden>");
    // After the recap and before the replay box, outside the view's own markup.
    expect(html.indexOf('id="demo-compare"')).toBeGreaterThan(html.indexOf('id="demo-recap"'));
    expect(html.indexOf('id="demo-compare"')).toBeLessThan(html.indexOf('id="demo-pill"'));
    // The text is compareSessionsText's, escaped: the same report the compare_sessions tool returns.
    const expected = compareSessionsText(comparison(), "opencode", { maxItems: 25 });
    const escaped = expected.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    expect(panel).toContain(`<pre class="rc-compare-text" id="demo-compare-text">${escaped}</pre>`);
    expect(panel).toContain("The real compare code, run when the page was built.");
    expect(panel).toContain("<code>compare_sessions</code>");
    expect(panel).toContain("A</b>, an earlier attempt at the same task, and <b>B</b>, the session this page replays");
    expect(panel).toContain("compare-sessions &lt;A&gt; &lt;B&gt;");
    expect(panel).toContain('href="https://github.com/baytechgenai-max/vibe-atlas#compare-two-sessions-by-id-compare-sessions"');
    // Reachable from the intro and the replay box, and opened at once with ?compare=open.
    expect(html).toMatch(/id="demo-intro-compare" aria-controls="demo-compare" aria-expanded="false"/);
    expect(html).toMatch(/id="demo-compare-open" aria-controls="demo-compare" aria-expanded="false"/);
    expect(html).toContain('if (compareParam === "open" || compareParam === "1") { setPanel(panels[1], true, "link"); say(panels[1].opened); }');
    // One panel at a time, and the comparison only from its buttons or the link (it never opens by itself).
    expect(html).toContain('if (other !== p && other.el && !other.el.hidden) setPanel(other, false, "swap");');
    // Its buttons toggle it: the first press opens it and moves focus to its title, the second closes
    // it; closing returns focus to the button that opened it, unless focus was somewhere else
    // (Escape from the search box keeps focus there) and only says it closed.
    expect(html).toMatch(/if \(p\.el\.hidden\) \{\s*\n\s*setPanel\(p, true, "button", b\);\s*\n\s*document\.getElementById\(p\.title\)\.focus\(\);\s*\n\s*\} else \{\s*\n\s*closePanel\(p, "button"\);\s*\n\s*\}/);
    expect(html).toContain('var lost = !active || active === document.body || p.el.contains(active);');
    expect(html).toContain("if (!lost) { say(p.closed); return; }");
    expect(html).toContain('var target = opener && opener.isConnected && opener.getClientRects().length > 0 ? opener : p.buttons[0];');
    // Its title is the only heading: an h2 under the view's h1 (like the recap's).
    expect([...panel.matchAll(/<h([1-6])\b/g)].map((match) => Number(match[1]))).toEqual([2]);
    expect(leaks.findLocalPaths(panel, [ROOT, os.homedir()])).toEqual([]);
  });

  test("refuses a compare session that is not on the snapshot or whose calls cannot be recapped", () => {
    const missing = structuredClone(compareSession);
    missing.steps[0]!.path = "packages/opencode/src/nowhere.ts";
    const badCompare = path.join(scratch, "bad.compare.json");
    fs.writeFileSync(badCompare, JSON.stringify(missing));
    const result = build(path.join(scratch, "bad4"), ["--compare", badCompare]);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("compare session does not fit the snapshot");
    expect(result.stderr).toContain("not in the snapshot");
    expect(fs.existsSync(path.join(scratch, "bad4", "index.html"))).toBe(false);

    const badCall = structuredClone(compareSession);
    badCall.steps[0]!.call = { tool: "Write" };
    fs.writeFileSync(badCompare, JSON.stringify(badCall));
    const callResult = build(path.join(scratch, "bad5"), ["--compare", badCompare]);
    expect(callResult.status).not.toBe(0);
    expect(callResult.stderr).toContain("compare step 0: call.tool");
    expect(fs.existsSync(path.join(scratch, "bad5", "index.html"))).toBe(false);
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
