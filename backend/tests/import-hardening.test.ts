/**
 * Hardening QA of the round-48 import/export surfaces: `vibe-atlas import <file.json>` and
 * `compare-sessions --md/--html` fed malformed, foreign, hostile or out-of-range JSON. Every bad
 * document must be a plain field error, exit 1 and write nothing — never a TypeError, a raw errno,
 * a stack trace or HTML injection — and a document that cannot be written must be one sentence
 * naming the file.
 *
 * The matrix is generated: every leaf field of every document shape, removed and given every
 * wrong type, plus the names of the prototype chain (`toString`, `__proto__`, …) where a value is
 * looked up in a table. Fixtures live in a temporary folder; no real agent config or session
 * folder is read.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseAtlasExport } from "../src/export-import.ts";

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-import-hardening-")));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

/** A copy of the environment with every agent override removed and HOME/XDG/APPDATA on `home`. */
function isolatedEnv(home: string): Record<string, string> {
  const env: Record<string, string | undefined> = { ...process.env };
  const overrides =
    /^(VIBE_ATLAS_|CLAUDE_CONFIG_DIR$|CODEX_HOME$|INTERPRETER_HOME$|GEMINI_CLI_HOME$|QWEN_HOME$|QWEN_RUNTIME_DIR$|KIMI_SHARE_DIR$|CRUSH_|OPENHANDS_|OH_|PI_|JANUS_|OMP_PROFILE$|REASONIX_|FREEHAND_HOME$|CODEWHALE_HOME$|JCODE_HOME$|QODER_|QODERCN_|FACTORY_|DEVIN_SESSIONS_DIR$|CLINE_|COPILOT_HOME$|CONTINUE_GLOBAL_DIR$|GOOSE_PATH_ROOT$|FORGE_CONFIG$|FREEBUFF_CONFIG_DIR$|OPENCODE_CONFIG_DIR$|MIMOCODE_HOME$|KILO_CONFIG_DIR$|AIDER_CHAT_HISTORY_FILE$|VSCODE_PORTABLE$|FLATPAK_XDG_|ANUS_HOME$)/;
  for (const key of Object.keys(env)) if (overrides.test(key)) delete env[key];
  const root = path.parse(home).root;
  return {
    ...(env as Record<string, string>),
    HOME: home,
    USERPROFILE: home,
    HOMEDRIVE: root.replace(/[\\/]+$/, ""),
    HOMEPATH: home.slice(root.length),
    APPDATA: path.join(home, "AppData", "Roaming"),
    LOCALAPPDATA: path.join(home, "AppData", "Local"),
    XDG_CONFIG_HOME: path.join(home, ".config"),
    XDG_DATA_HOME: path.join(home, ".local", "share"),
    XDG_STATE_HOME: path.join(home, ".local", "state"),
  };
}

const HOME = path.join(tmp, "home");
const ENV = { ...isolatedEnv(HOME), TZ: "UTC" };
for (const dir of [HOME, path.join(HOME, ".config"), path.join(HOME, ".local", "share")]) fs.mkdirSync(dir, { recursive: true });
const CLI = path.join(import.meta.dir, "..", "src", "index.ts");
const CASES = path.join(tmp, "cases");
fs.mkdirSync(CASES, { recursive: true });

let caseNumber = 0;
function runCli(args: string[]): { status: number | null; stdout: string; stderr: string } {
  const res = spawnSync(process.execPath, [CLI, ...args], { env: ENV, encoding: "utf8", cwd: tmp, timeout: 60_000 });
  return { status: res.status, stdout: res.stdout ?? "", stderr: res.stderr ?? "" };
}
function writeCase(doc: unknown): string {
  const file = path.join(CASES, `doc-${++caseNumber}.json`);
  fs.writeFileSync(file, typeof doc === "string" ? doc : JSON.stringify(doc));
  return file;
}

// ---------------------------------------------------------------------------------------------
// Document shapes (the ones `export --json` and `compare-sessions --json` write).

type Doc = Record<string, unknown>;

const sessionDoc = (): Doc => ({
  kind: "session",
  version: 1,
  generatedAt: 1766966400000,
  folder: "proj",
  title: "A session",
  source: "claude-code",
  agentName: "Claude Code",
  session: { id: "aaaabbbb-cccc", start: 1766966400000, end: 1766966460000, durationMs: 60000, toolCalls: 3, subagents: 0, commands: 1, failedCommands: 0, failedEdits: 0 },
  edited: [{ path: "src/a.ts", added: 10, removed: 2, edits: 2, created: false, deleted: false, test: false, risk: "touches CI" }],
  byCommands: [],
  outside: [],
  touched: { areas: [{ area: "src", files: 1, added: 10, removed: 2 }], reads: { files: 1, searches: 0, outsideFiles: 0, areas: [{ area: "src", files: 1 }] }, added: 10, removed: 2 },
  worthALook: [{ kind: "file", path: "src/a.ts", reason: "CI file" }],
  review: { look: 1, ok: 0, unknown: 0, items: [{ status: "look", label: "Tests ran?", detail: "No test run after the last edit.", files: ["src/a.ts"] }] },
  notes: ["Note one"],
});

const overviewDoc = (): Doc => ({
  kind: "overview",
  version: 1,
  generatedAt: 1766966400000,
  folder: "proj",
  agent: "auto",
  empty: false,
  stats: {
    total: 1,
    agents: [{ agent: "claude-code", sessions: 1, prompts: 2, filesChanged: 1, commands: 1, activeDays: 1, firstActivity: 1766966400000, lastActivity: 1766966460000, averageSessionLengthMs: 60000, totalSessionMs: 60000 }],
    totals: { sessions: 1, prompts: 2, filesChanged: 1, commands: 1, activeDays: 1, firstActivity: 1766966400000, lastActivity: 1766966460000, averageSessionLengthMs: 60000, totalSessionMs: 60000 },
    busiestAgent: null,
  },
  sessions: [{ index: 1, id: "aaaabbbb", agent: "claude-code", agentName: "Claude Code", start: 1766966400000, end: 1766966460000, durationMs: 60000, toolCalls: 3, edited: 1, created: 0, byCommands: null, commands: 1, flags: 1, areas: ["src"] }],
  files: [{ path: "src/a.ts", sessions: 1, edits: 2, added: 10, removed: 2, created: false, deleted: false, test: false, risk: "touches CI" }],
  hotspots: [{ path: "src/a.ts", lines: 100, churn: 3, score: 1.5, language: "TypeScript" }],
  codebase: { files: 2, lines: 200, dirty: 0, isRepo: true, churnDays: 30 },
});

const cmpSide = (id: string): Doc => ({
  id,
  agent: "claude-code",
  title: "A session",
  folder: "proj",
  start: 1766966400000,
  end: 1766966460000,
  prompts: 2,
  edited: ["src/a.ts"],
  byCommands: [],
  commands: 1,
  commandList: ["npm test"],
  riskyCommands: [{ command: "rm -rf build", reason: "deletes recursively" }],
});
const comparisonDoc = (): Doc => ({
  a: cmpSide("aaaabbbb-1111"),
  b: cmpSide("ccccdddd-2222"),
  diff: {
    files: { onlyA: ["x.ts"], onlyB: [], both: ["src/a.ts"] },
    byCommands: { onlyA: [], onlyB: [], both: [] },
    commands: { onlyA: ["npm test"], onlyB: [], both: ["npm test"] },
    prompts: { a: 2, b: 2, difference: 0 },
    sameSession: false,
    sameAgent: true,
    sameFolder: true,
    continuation: false,
    later: null,
    identical: false,
  },
  overlaps: { filesEdited: ["src/a.ts"], filesByCommands: [], commands: ["npm test"], timeMs: 1000, from: 1766966400000, to: 1766966460000 },
});

/** `doc` with the dot path removed, or set to a value (a new object each time). */
function mutate(doc: Doc, atPath: string[], op: { remove: true } | { set: unknown }): Doc {
  const copy = JSON.parse(JSON.stringify(doc)) as Doc;
  let target = copy as Record<string, unknown>;
  for (const key of atPath.slice(0, -1)) target = target[key] as Record<string, unknown>;
  const last = atPath[atPath.length - 1]!;
  if ("remove" in op) delete target[last];
  else target[last] = op.set;
  return copy;
}

/** Every leaf path: into plain objects, and into the first item of an array of objects. */
function leaves(doc: unknown, atPath: string[] = []): string[][] {
  if (Array.isArray(doc)) return doc.length > 0 && doc[0] && typeof doc[0] === "object" ? leaves(doc[0], [...atPath, "0"]) : [atPath];
  if (!doc || typeof doc !== "object") return [];
  const out: string[][] = [];
  for (const [key, value] of Object.entries(doc as Doc)) {
    const next = [...atPath, key];
    if (value && typeof value === "object" && !Array.isArray(value)) out.push(...leaves(value, next));
    else if (Array.isArray(value) && value.length > 0 && typeof value[0] === "object" && value[0] !== null) out.push(...leaves(value, next));
    else out.push(next);
  }
  return out;
}

/** The message a parse throws, after checking it is an ordinary Error, not a runtime one. */
function parseError(text: string): string {
  try {
    parseAtlasExport(text);
  } catch (error) {
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).constructor.name).not.toMatch(/TypeError|RangeError|ReferenceError/);
    const message = (error as Error).message;
    expect(message).not.toMatch(/is not a function|Cannot read propert|Invalid time value/);
    return message;
  }
  return "";
}

const WRONG_TYPES: unknown[] = [null, [], {}, 123, true, "text"];
/** Fields an export document may leave out (`ExportFileRow` / `ExportFlag` optional members). */
const OPTIONAL = new Set(["risk", "committedOrUndone", "committed", "byRule", "byCommandsNote", "count"]);

describe("parseAtlasExport: every field, missing or wrongly typed, is a plain error naming it", () => {
  const shapes: [string, () => Doc][] = [
    ["session", sessionDoc],
    ["overview", overviewDoc],
    ["comparison", comparisonDoc],
  ];
  for (const [name, build] of shapes) {
    test(`${name} document`, () => {
      const doc = build();
      let checked = 0;
      for (const atPath of leaves(doc)) {
        const leaf = atPath[atPath.length - 1]!;
        // Missing: an error that names the field. (`kind` gone means "not an export this command
        // can read": the message names the two shapes instead, by design. A field the shape marks
        // optional may be gone.)
        const missing = parseError(JSON.stringify(mutate(doc, atPath, { remove: true })));
        if (leaf === "kind") expect(missing).toContain("export document");
        else if (OPTIONAL.has(leaf)) expect(missing).toBe("");
        else expect(missing).toContain(leaf);
        // Wrong type: an error (for a value that is not allowed) that names the field, or accepted
        // where the shape allows it (null for a count or a time, 123 for a time): never a crash.
        for (const value of WRONG_TYPES) {
          const message = parseError(JSON.stringify(mutate(doc, atPath, { set: value })));
          if (message !== "") expect(message).toContain(leaf);
          checked++;
        }
      }
      expect(checked).toBeGreaterThan(30);
    });
  }

  test("an agent id, a review status and a document kind are looked up on the table itself, not on the prototype chain", () => {
    const names = ["toString", "constructor", "__proto__", "hasOwnProperty", "valueOf", "isPrototypeOf"];
    for (const name of names) {
      expect(parseError(JSON.stringify({ ...sessionDoc(), source: name }))).toContain("source must be a known agent");
      const session = sessionDoc();
      (session.review as Doc).items = [{ status: name, label: "L", detail: "D", files: [] }];
      expect(parseError(JSON.stringify(session))).toContain("status must be look, ok, unknown or note");
      expect(parseError(JSON.stringify({ ...overviewDoc(), agent: name }))).toContain('agent must be a known agent, "git" or "auto"');
      const agents = overviewDoc();
      ((agents.stats as Doc).agents as Doc[])[0]!.agent = name;
      expect(parseError(JSON.stringify(agents))).toContain("agent must be a known agent");
      const sessions = overviewDoc();
      (sessions.sessions as Doc[])[0]!.agent = name;
      expect(parseError(JSON.stringify(sessions))).toContain("agent must be a known agent");
      expect(parseError(JSON.stringify({ ...comparisonDoc(), a: { ...cmpSide("a"), agent: name } }))).toContain("agent must be a known agent");
      expect(parseError(JSON.stringify({ ...comparisonDoc(), b: { ...cmpSide("b"), agent: name } }))).toContain("agent must be a known agent");
    }
  });

  test("a session document needs its folder and title, an overview its folder: a missing one is a field error", () => {
    for (const key of ["folder", "title"]) {
      const doc = sessionDoc();
      delete doc[key];
      expect(parseError(JSON.stringify(doc))).toBe(`Not a valid export document: ${key} must be a string (it is missing).`);
    }
    const overview = overviewDoc();
    delete overview.folder;
    expect(parseError(JSON.stringify(overview))).toBe("Not a valid export document: folder must be a string (it is missing).");
    // Wrong type, too: no "Cannot read properties of null".
    expect(parseError(JSON.stringify({ ...sessionDoc(), title: null }))).toBe("Not a valid export document: title must be a string (it is null).");
    // (A plain object prints as "object", without the article `describeValue` gives arrays and null.)
    expect(parseError(JSON.stringify({ ...overviewDoc(), folder: {} }))).toContain("folder must be a string");
  });

  test("a time a Date cannot hold is refused instead of formatted as 'Invalid time value'", () => {
    for (const value of [1e300, -1e300, 8.64e15 + 1, -8.64e15 - 1, 1e20]) {
      expect(parseError(JSON.stringify({ ...sessionDoc(), generatedAt: value }))).toContain("generatedAt must be a time in Unix milliseconds a Date can hold");
      const session = sessionDoc();
      (session.session as Doc).start = value;
      expect(parseError(JSON.stringify(session))).toContain("session.start must be a time in Unix milliseconds a Date can hold");
      const sessionEnd = sessionDoc();
      (sessionEnd.session as Doc).end = value;
      expect(parseError(JSON.stringify(sessionEnd))).toContain("session.end must be a time in Unix milliseconds a Date can hold");
      expect(parseError(JSON.stringify({ ...overviewDoc(), generatedAt: value }))).toContain("generatedAt must be a time in Unix milliseconds a Date can hold");
      const overview = overviewDoc();
      (overview.sessions as Doc[])[0]!.start = value;
      expect(parseError(JSON.stringify(overview))).toContain("sessions[0].start must be a time in Unix milliseconds a Date can hold");
      const agent = overviewDoc();
      (((agent.stats as Doc).agents as Doc[])[0] as Doc).lastActivity = value;
      expect(parseError(JSON.stringify(agent))).toContain("stats.agents[0].lastActivity must be a time in Unix milliseconds a Date can hold");
      expect(parseError(JSON.stringify({ ...comparisonDoc(), a: { ...cmpSide("a"), start: value } }))).toContain("a.start must be a time in Unix milliseconds a Date can hold");
      const overlaps = comparisonDoc();
      (overlaps.overlaps as Doc).from = value;
      expect(parseError(JSON.stringify(overlaps))).toContain("overlaps.from must be a time in Unix milliseconds a Date can hold");
    }
    // The largest time a Date can hold still passes.
    expect(parseAtlasExport(JSON.stringify({ ...sessionDoc(), generatedAt: 8.64e15 })).kind).toBe("export");
  });
});

// ---------------------------------------------------------------------------------------------
// CLI: hostile content, unwritable targets.

const HOSTILE = '</code><script>alert("x")</script><img src=x onerror=alert(1)>\n## injected\n[x](javascript:alert(1)) \u202e\u0000';

/** Markdown with every code span removed (a path or command is shown as code, where markup is literal). */
function outsideCodeSpans(markdown: string): string {
  let out = "";
  let i = 0;
  while (i < markdown.length) {
    if (markdown[i] !== "`") {
      out += markdown[i++];
      continue;
    }
    let open = i;
    while (markdown[open] === "`") open++;
    const fence = open - i;
    // A run at least as long as the opening fence closes the span; a shorter one is content.
    let k = open;
    while (k < markdown.length) {
      if (markdown[k] !== "`") {
        k++;
        continue;
      }
      let run = k;
      while (markdown[run] === "`") run++;
      if (run - k >= fence) {
        k = run;
        break;
      }
      k = run;
    }
    i = k;
  }
  return out;
}

/** The session document with hostile strings in every free-text field (the ids the checker constrains stay real). */
function hostileSession(): Doc {
  const doc = sessionDoc();
  doc.folder = `proj ${HOSTILE}`;
  doc.title = `Title ${HOSTILE}`;
  doc.agentName = `Agent ${HOSTILE}`;
  doc.edited = [{ path: `p ${HOSTILE}`, added: 1, removed: 0, edits: 1, created: false, deleted: false, test: false, risk: `risk ${HOSTILE}` }];
  doc.touched = { added: 0, removed: 0, areas: [{ area: `area ${HOSTILE}`, files: 1, added: 0, removed: 0 }], reads: { files: 0, searches: 0, outsideFiles: 0, areas: [] } };
  doc.worthALook = [{ kind: "file", path: `p ${HOSTILE}`, reason: `reason ${HOSTILE}` }, { kind: "command", path: null, reason: `reason ${HOSTILE}`, count: 2 }];
  doc.review = { look: 1, ok: 0, unknown: 0, items: [{ status: "look", label: `label ${HOSTILE}`, detail: `detail ${HOSTILE}`, files: [`p ${HOSTILE}`] }] };
  doc.notes = [`note ${HOSTILE}`];
  return doc;
}

/** The overview document with hostile strings in every free-text field. */
function hostileOverview(): Doc {
  const doc = overviewDoc();
  doc.folder = `proj ${HOSTILE}`;
  (doc.sessions as Doc[])[0]!.agentName = `Agent ${HOSTILE}`;
  (doc.sessions as Doc[])[0]!.areas = [`area ${HOSTILE}`];
  doc.files = [{ path: `p ${HOSTILE}`, sessions: 1, edits: 1, added: 1, removed: 0, created: false, deleted: false, test: false, risk: `risk ${HOSTILE}` }];
  doc.hotspots = [{ path: `p ${HOSTILE}`, lines: 1, churn: 1, score: 1, language: `Lang ${HOSTILE}` }];
  return doc;
}

/** The comparison document with hostile strings in every free-text field. */
function hostileComparison(): Doc {
  const side: Doc = {
    id: `id ${HOSTILE}`,
    agent: "claude-code",
    title: `Title ${HOSTILE}`,
    folder: `folder ${HOSTILE}`,
    start: 1766966400000,
    end: 1766966460000,
    prompts: 1,
    edited: [`p ${HOSTILE}`],
    byCommands: [],
    commands: 1,
    commandList: [`cmd ${HOSTILE}`],
    riskyCommands: [{ command: `cmd ${HOSTILE}`, reason: `reason ${HOSTILE}` }],
  };
  return {
    ...comparisonDoc(),
    a: side,
    b: { ...cmpSide("bbbb2222") },
    diff: { ...(comparisonDoc().diff as Doc), files: { onlyA: [`x ${HOSTILE}`], onlyB: [], both: [] } },
  };
}

describe("import CLI: hostile content is escaped, masked and exit 0", () => {
  test("markup in every free-text field of every document is escaped and never runs", () => {
    for (const [name, doc] of [["session", hostileSession()], ["overview", hostileOverview()], ["comparison", hostileComparison()]] as [string, Doc][]) {
      const source = writeCase(doc);
      const html = path.join(tmp, `hostile-${name}.html`);
      const htmlRun = runCli(["import", source, "--html", html]);
      expect(htmlRun.status).toBe(0);
      const page = fs.readFileSync(html, "utf8");
      // No tag or attribute comes from a value: the markup is text ("&lt;script&gt;"), and no
      // event handler or javascript: URL exists on any real tag of the page.
      expect(page).not.toMatch(/<script/i);
      expect(page).not.toMatch(/<img/i);
      expect(page).not.toMatch(/<[a-z][^>]*\son[a-z]+\s*=/i);
      expect(page).not.toMatch(/<a\s[^>]*javascript:/i);
      expect(page).toContain("&lt;script&gt;");
      // The CSP still allows only the page's own stylesheet, by hash.
      const style = /<style>([\s\S]*?)<\/style>/.exec(page)?.[1] ?? "";
      expect(page).toContain(`default-src 'none'; style-src 'sha256-${createHash("sha256").update(style, "utf8").digest("base64")}'`);
      const md = path.join(tmp, `hostile-${name}.md`);
      expect(runCli(["import", source, "--md", md]).status).toBe(0);
      // Outside code spans no Markdown structure is created by a value. (A path or command is
      // shown as a code span on purpose: the existing Markdown escaping tests pin that form.)
      const text = outsideCodeSpans(fs.readFileSync(md, "utf8"));
      for (const line of text.split("\n")) expect(line.startsWith("## injected")).toBe(false);
      // A link needs an unescaped bracket: `\[x\](javascript:…)` renders as text.
      expect(text).not.toMatch(/(?<!\\)\]\(\s*javascript:/i);
    }
  }, 90_000);

  test("home paths and secrets a hand-edited document carries are masked in the page it renders", () => {
    const doc = sessionDoc();
    doc.folder = "proj";
    doc.title = "Work in /Users/someone/private with ghp_abcdefghijklmnopqrstuvwxyz0123456789";
    doc.edited = [{ path: "/home/alice/.ssh/id_rsa", added: 1, removed: 0, edits: 1, created: false, deleted: false, test: false }];
    doc.worthALook = [{ kind: "file", path: "/Users/someone/private/key", reason: "token sk-live-1234567890abcdefghij" }];
    (doc.review as Doc).items = [{ status: "look", label: "Check /Users/someone/x", detail: "Authorization: Bearer abcdefgh1234567890", files: ["/home/alice/x"] }];
    doc.notes = ["Note /Users/someone/y"];
    const source = writeCase(doc);
    const html = path.join(tmp, "masked.html");
    const md = path.join(tmp, "masked.md");
    expect(runCli(["import", source, "--html", html]).status).toBe(0);
    expect(runCli(["import", source, "--md", md]).status).toBe(0);
    for (const text of [fs.readFileSync(html, "utf8"), fs.readFileSync(md, "utf8")]) {
      expect(text).not.toContain("/Users/someone");
      expect(text).not.toContain("/home/alice");
      expect(text).not.toContain("ghp_abcdefghij");
      expect(text).not.toContain("sk-live-1234567890");
      expect(text).not.toContain("abcdefgh1234567890");
      expect(text).toContain("~");
    }
    // `--json` still prints the parsed object unchanged (masking is for the rendered document only).
    const json = runCli(["import", source, "--json"]);
    expect(json.status).toBe(0);
    const back = JSON.parse(json.stdout) as Doc;
    expect(back.title).toBe(doc.title);
    expect((back.edited as Doc[])[0]!.path).toBe("/home/alice/.ssh/id_rsa");
  });

  test("a bad document is exit 1, one line and nothing written (not even over an existing file)", () => {
    const target = path.join(tmp, "existing.html");
    fs.writeFileSync(target, "SENTINEL");
    for (const doc of [{ ...sessionDoc(), title: null }, { ...sessionDoc(), generatedAt: 1e300 }, { ...overviewDoc(), agent: "toString" }, { ...comparisonDoc(), a: { ...cmpSide("a"), start: 1e300 } }]) {
      const run = runCli(["import", writeCase(doc), "--html", target]);
      expect(run.status).toBe(1);
      expect(run.stderr).not.toMatch(/TypeError|RangeError|Cannot read propert|is not a function|Invalid time value|    at /);
      expect(run.stderr.split("\n").filter(Boolean).length).toBe(1);
      expect(fs.readFileSync(target, "utf8")).toBe("SENTINEL");
    }
  });

  test("deep junk and prototype keys are a plain refusal, and the JSON comes back as it went in", () => {
    const deep = writeCase(`${'{"a":'.repeat(20_000)}1${"}".repeat(20_000)}`);
    const runDeep = runCli(["import", deep]);
    expect(runDeep.status).toBe(1);
    expect(runDeep.stderr).not.toMatch(/TypeError|RangeError|    at /);

    const withPrototypeKeys = writeCase('{"__proto__":{"polluted":true},"constructor":{"x":1},"kind":"session","version":1,"generatedAt":1,"folder":"f","title":"t","source":"claude-code","agentName":"a","session":{"id":"a","start":null,"end":null,"durationMs":null,"toolCalls":0,"subagents":0,"commands":0,"failedCommands":0,"failedEdits":0},"edited":[],"byCommands":[],"outside":[],"touched":{"added":0,"removed":0,"areas":[],"reads":{"files":0,"searches":0,"outsideFiles":0,"areas":[]}},"worthALook":[],"review":{"look":0,"ok":0,"unknown":0,"items":[]},"notes":[]}');
    const runProto = runCli(["import", withPrototypeKeys, "--json"]);
    expect(runProto.status).toBe(0);
    expect(JSON.parse(runProto.stdout)).toMatchObject({ kind: "session", folder: "f", title: "t" });

    // A 100,000-character value is one page: no truncation and no crash.
    const big = writeCase({ ...sessionDoc(), title: "<".repeat(100_000) });
    const bigTarget = path.join(tmp, "big.html");
    expect(runCli(["import", big, "--html", bigTarget]).status).toBe(0);
    expect(fs.statSync(bigTarget).size).toBeGreaterThan(100_000);
    expect(fs.readFileSync(bigTarget, "utf8")).not.toContain("<script");
  }, 90_000);
});

describe("documents: an unwritable output file is one sentence, not a raw errno", () => {
  const good = () => writeCase(comparisonDoc());

  test("a target that is a folder", () => {
    const folder = path.join(tmp, "a-folder");
    fs.mkdirSync(folder, { recursive: true });
    const run = runCli(["import", good(), "--html", folder]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("Cannot write ");
    expect(run.stderr).toContain("that is a folder");
    expect(run.stderr).not.toContain("EISDIR");
    expect(run.stderr).not.toContain("illegal operation");
    expect(run.stderr).not.toMatch(/    at /);
  }, 60_000);

  test("a target inside a folder that does not exist", () => {
    const run = runCli(["import", good(), "--md", path.join(tmp, "no", "such", "folder", "out.md")]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("Cannot write ");
    expect(run.stderr).toContain("there is no folder with that name");
    expect(run.stderr).not.toContain("ENOENT");
    expect(run.stderr).not.toContain("no such file or directory");
  }, 60_000);

  test("every document command shares the plain writer", () => {
    const folder = path.join(tmp, "another-folder");
    fs.mkdirSync(folder, { recursive: true });
    // (`export` and `compare-sessions` stop at "no such session" before they write, so their
    // writer is covered above by `import`, which writes the same way.)
    for (const args of [["digest", "--md", folder], ["weekly", "--html", folder], ["timeline", "--md", folder], ["report", "--md", folder], ["search", "needle", "--html", folder]]) {
      const run = runCli(args);
      expect(run.status).toBe(1);
      expect(run.stderr).toContain("Cannot write ");
      expect(run.stderr).not.toContain("EISDIR");
      expect(run.stderr).not.toMatch(/    at /);
    }
  }, 120_000);
});
