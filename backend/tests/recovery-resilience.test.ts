/**
 * Round 49 resilience: corrupt, truncated, empty, binary and older-schema session transcripts;
 * a session file that disappears between scan and read; a truncated, hand-edited or older-version
 * export JSON; and the CLI's document writers (atomic: a failed write leaves an existing target
 * untouched and no temporary file behind).
 *
 * Every fixture lives in a temporary folder; HOME/XDG/APPDATA point at a scratch home and no
 * real agent folder is read.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseAiderHistory } from "../src/aider-session.ts";
import { parseCodebuffSession } from "../src/codebuff-session.ts";
import { parseClineSession, loadClineSession } from "../src/cline-session.ts";
import { parseCodewhaleSession } from "../src/codewhale-session.ts";
import { parseCodexTranscript, loadCodexSession } from "../src/codex-session.ts";
import { parseCopilotSession, loadCopilotSession } from "../src/copilot-session.ts";
import { parseCursorTranscript, loadCursorSession } from "../src/cursor-session.ts";
import { parseDeepCodeSession } from "../src/deepcode-session.ts";
import { parseDevinLog } from "../src/devin-session.ts";
import { parseDroidTranscript } from "../src/droid-session.ts";
import { parseFreeHandJournal, parseFreeHandTranscript } from "../src/freehand-session.ts";
import { parseGeminiSession, loadGeminiSession } from "../src/gemini-session.ts";
import { loadJcodeSession, parseJcodeSession } from "../src/jcode-session.ts";
import { parseKimiSession } from "../src/kimi-session.ts";
import { parseOmpSession } from "../src/omp-session.ts";
import { parseOpenHandsSession } from "../src/openhands-session.ts";
import { parsePiSession } from "../src/pi-session.ts";
import { parseQwenSession } from "../src/qwen-session.ts";
import { parseReasonixSession } from "../src/reasonix-session.ts";
import { parseRooSession } from "../src/roo-session.ts";
import { parseVibeSession } from "../src/vibe-session.ts";
import { exportHtml } from "../src/recap-export.ts";
import { runRecap } from "../src/recap-run.ts";
import { buildRecap, findClaudeSessions, loadClaudeSession, parseClaudeTranscript, type ParsedSession } from "../src/session-recap.ts";
import { loadSession } from "../src/sessions.ts";
import { AtlasStore } from "../src/store.ts";
import { ZedThread } from "../src/zed-session.ts";
import { removeTempDir } from "./support/tmp.ts";

const FIX = path.join(import.meta.dir, "fixtures");
const fixture = (name: string): string => fs.readFileSync(path.join(FIX, name), "utf8");
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-recovery-")));
afterAll(() => {
  // A test makes folders read-only; make them writable again so the temp folder can be removed.
  for (const name of ["ro", path.join("ro", "html"), path.join("ro", "md")]) {
    try {
      fs.chmodSync(path.join(tmp, name), 0o755);
    } catch {}
  }
  removeTempDir(tmp);
});

/** A copy of the environment with every agent override removed and HOME/XDG/APPDATA on `home`. */
function isolatedEnv(home: string): Record<string, string> {
  const env: Record<string, string | undefined> = { ...process.env };
  const overrides =
    /^(VIBE_ATLAS_|CLAUDE_CONFIG_DIR$|CODEX_HOME$|INTERPRETER_HOME$|GEMINI_CLI_HOME$|QWEN_HOME$|QWEN_RUNTIME_DIR$|KIMI_SHARE_DIR$|CRUSH_|OPENHANDS_|OH_|PI_|JANUS_|OMP_PROFILE$|REASONIX_|FREEHAND_HOME$|CODEWHALE_HOME$|JCODE_|CODECRUFT_|CODECLIENT_|AMAZONQ_|AIDER_|ZED_|CONTINUE_|VSCODE_|GOOSE_|COPILOT_|CLINE_|ROO_|KILO_|OPENCODE_|MIMOCODE_|QODER_|DROID_|FACTORY_|DEVIN_|VIBE_)/;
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
function runCli(args: string[]): { status: number | null; stdout: string; stderr: string } {
  const res = spawnSync(process.execPath, [CLI, ...args], { env: ENV, encoding: "utf8", cwd: tmp, timeout: 90_000 });
  return { status: res.status, stdout: res.stdout ?? "", stderr: res.stderr ?? "" };
}

let fileNo = 0;
function writeTemp(content: string | Buffer, name?: string): string {
  const file = path.join(tmp, name ?? `f-${++fileNo}`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}

/** The session is shaped as every parser promises: numbers are numbers, times a Date can hold. */
function expectSafeSession(session: ParsedSession, label: string): void {
  expect(typeof session.toolCalls, `${label}: toolCalls`).toBe("number");
  expect(Number.isFinite(session.toolCalls), `${label}: toolCalls finite`).toBe(true);
  expect(Array.isArray(session.touches), `${label}: touches`).toBe(true);
  for (const key of ["start", "end", "firstPrompt", "firstCall"] as const) {
    const value = session[key];
    if (value !== undefined) expect(Number.isFinite(value) && Math.abs(value) <= 8.64e15, `${label}: ${key} is a time a Date can hold (${value})`).toBe(true);
  }
  for (const touch of session.touches) if (touch.at !== undefined) expect(Number.isFinite(touch.at) && Math.abs(touch.at) <= 8.64e15, `${label}: touch.at (${touch.at})`).toBe(true);
  // The recap and the shareable HTML page build from whatever was read, without throwing.
  const recap = buildRecap(session, [path.join(tmp, "work", "app")]);
  const page = exportHtml(recap, null, { version: "0.9.0" });
  expect(page.startsWith("<!doctype html>"), `${label}: export page`).toBe(true);
  expect(page, `${label}: no Invalid Date`).not.toContain("Invalid Date");
  expect(page, `${label}: no NaN`).not.toContain("NaN");
}

const workCwd = path.join(tmp, "work", "app");
fs.mkdirSync(workCwd, { recursive: true });
const utf8 = (bytes: Buffer): string => bytes.toString("utf8");

// ---------------------------------------------------------------------------------------------
// JSONL transcripts: Claude Code, Codex, Cursor, Copilot CLI, Gemini CLI.

const JSONL: [string, string, (text: string) => ParsedSession, (session: any) => Promise<ParsedSession>][] = [
  ["claude-code", "claude-bash-failed-test.jsonl", (t) => parseClaudeTranscript(t, workCwd), (s) => loadClaudeSession(s, workCwd)],
  ["codex", "codex-exec-failed-test.jsonl", (t) => parseCodexTranscript(t, workCwd), (s) => loadCodexSession(s, workCwd)],
  ["cursor", "cursor-agent-session.jsonl", (t) => parseCursorTranscript(t, workCwd), (s) => loadCursorSession(s, workCwd)],
  ["copilot", "copilot-cli-session.jsonl", (t) => parseCopilotSession(t, workCwd), (s) => loadCopilotSession(s, workCwd)],
  ["gemini", "gemini-cli-session.jsonl", (t) => parseGeminiSession(t, workCwd), (s) => loadGeminiSession(s, workCwd)],
];

const BINARY_JUNK = Buffer.from([0x00, 0x00, 0x00, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0xfe, 0x00, 0x01, 0x02, 0xc3, 0x28, 0x80, 0x1f, 0x8b, 0x08, 0x00]);

describe("JSONL transcripts: truncated mid-line, crash mid-write, empty, binary junk", () => {
  for (const [name, file, parse, load] of JSONL) {
    test(`${name}: a cut anywhere keeps what came before, a partial last line is skipped, nothing throws`, async () => {
      const text = fixture(file);
      const full = parse(text);
      expect(full.toolCalls).toBeGreaterThan(0);
      const lines = text.split("\n");
      // Every line boundary: counts never go backwards and never exceed the whole file.
      let last = 0;
      for (let k = 1; k <= lines.length; k++) {
        const part = parse(lines.slice(0, k).join("\n"));
        expectSafeSession(part, `${name}@line${k}`);
        expect(part.toolCalls, `${name}@line${k}`).toBeGreaterThanOrEqual(last);
        expect(part.toolCalls, `${name}@line${k}`).toBeLessThanOrEqual(full.toolCalls);
        last = part.toolCalls;
      }
      // A cut in the middle of a line (no closing brace, no newline) is one partial JSON line.
      for (const fraction of [0.25, 0.5, 0.75, 0.9]) {
        const cut = Math.floor(text.length * fraction);
        const part = parse(text.slice(0, cut));
        expectSafeSession(part, `${name} cut ${fraction}`);
        expect(part.toolCalls).toBeLessThanOrEqual(full.toolCalls);
      }
      // Crash mid-write: the whole file plus the first half of its last line, no trailing newline.
      const lastLine = lines.filter((l) => l.trim()).at(-1)!;
      const crashed = `${text.trimEnd()}\n${lastLine.slice(0, Math.max(1, Math.floor(lastLine.length / 2)))}`;
      const parsedCrash = parse(crashed);
      expectSafeSession(parsedCrash, `${name} crash`);
      expect(parsedCrash.toolCalls).toBe(parse(text.trimEnd()).toolCalls);
      const loadedCrash = await load({ id: "crash", file: writeTemp(crashed), modified: 0 });
      expect(loadedCrash.toolCalls).toBe(full.toolCalls);
    });

    test(`${name}: empty, whitespace, binary junk and pure garbage read as an empty session, never an error`, async () => {
      const variants: [string, string | Buffer][] = [
        ["empty", ""],
        ["newline", "\n"],
        ["spaces", "   \n\t\n"],
        ["nul bytes", Buffer.alloc(64, 0)],
        ["binary", BINARY_JUNK],
        ["garbage", "not json at all\n{broken\n[1,2,\n\"unterminated\n"],
        ["bom + garbage", "\uFEFF{broken\n"],
      ];
      for (const [label, content] of variants) {
        const text = typeof content === "string" ? content : utf8(content);
        const parsed = parse(text);
        expectSafeSession(parsed, `${name}/${label}`);
        expect(parsed.toolCalls, `${name}/${label}`).toBe(0);
        const loaded = await load({ id: "x", file: writeTemp(content), modified: 0 });
        expectSafeSession(loaded, `${name}/${label} loaded`);
        expect(loaded.toolCalls, `${name}/${label} loaded`).toBe(0);
      }
    });
  }
});

describe("JSONL transcripts: older-schema shapes (missing fields, older timestamp formats)", () => {
  for (const [name, file, parse, load] of JSONL) {
    test(`${name}: any top-level field missing or nulled, and any time in another format, still reads`, () => {
      const text = fixture(file);
      const full = parse(text);
      const objects = text
        .split("\n")
        .map((line) => {
          try {
            return JSON.parse(line);
          } catch {
            return null;
          }
        })
        .filter((o): o is Record<string, unknown> => !!o && typeof o === "object" && !Array.isArray(o));
      expect(objects.length).toBeGreaterThan(0);
      const keys = [...new Set(objects.flatMap((o) => Object.keys(o)))];
      const joined = (mutated: Record<string, unknown>[]) => mutated.map((o) => JSON.stringify(o)).join("\n");

      // Every top-level field, removed; then nulled. An older transcript wrote fewer of them.
      for (const key of keys) {
        for (const mode of ["removed", "null"] as const) {
          const mutated = objects.map((o) => {
            const copy = { ...o };
            if (mode === "removed") delete copy[key];
            else copy[key] = null;
            return copy;
          });
          const parsed = parse(joined(mutated));
          expectSafeSession(parsed, `${name} ${key} ${mode}`);
          expect(parsed.toolCalls).toBeLessThanOrEqual(full.toolCalls);
        }
      }
      // Older timestamp formats: epoch seconds, epoch ms, date only, no milliseconds, an offset,
      // zero, negative, out of a Date's range, empty, null, a boolean. Any remaining times stay safe.
      const timeKeys = keys.filter((k) => /time|ts$|date|created|updated|^at$/i.test(k));
      const formats: unknown[] = [1766224800, 1766224800000, "2026-12-20", "2026-12-20T10:00:00Z", "2026-12-20 10:00:00", "2026-12-20T10:00:00.000+08:00", 0, -1, 1e20, "", null, true];
      for (const key of timeKeys) {
        for (const format of formats) {
          const mutated = objects.map((o) => ({ ...o, [key]: format }));
          const parsed = parse(joined(mutated));
          expectSafeSession(parsed, `${name} ${key}=${JSON.stringify(format)}`);
        }
      }
      // Older message shapes: a message given as plain text instead of its structured form, and a
      // missing nested message on one line (the rest of the file still counts).
      const textOnly = objects.map((o) => {
        const copy: Record<string, unknown> = { ...o };
        if (copy.message && typeof copy.message === "object" && !Array.isArray(copy.message)) copy.message = "plain prompt text";
        if (Array.isArray(copy.content)) copy.content = "plain prompt text";
        return copy;
      });
      expectSafeSession(parse(joined(textOnly)), `${name} plain-text messages`);
    });

    test(`${name}: through the file loader, a missing field or an older time still loads`, async () => {
      const lines = fixture(file)
        .split("\n")
        .filter((l) => l.trim())
        .map((line) => {
          const o = JSON.parse(line) as Record<string, unknown>;
          delete o.cwd;
          for (const key of Object.keys(o)) if (/time|ts$|created|updated/i.test(key)) o[key] = 1766224800000;
          return JSON.stringify(o);
        });
      const session = { id: "old", file: writeTemp(lines.join("\n") + "\n"), modified: 0 };
      const loaded = await load(session);
      expectSafeSession(loaded, `${name} older loader`);
    });
  }
});

// ---------------------------------------------------------------------------------------------
// Cline / Roo Code / Kilo Code task folders (two JSON files: the API conversation and the UI messages).

describe("task-folder transcripts (Cline, Roo Code, Kilo Code): truncated, missing, empty or binary JSON files", () => {
  const clineApi = fixture("cline-task/api_conversation_history.json");
  const clineUi = fixture("cline-task/ui_messages.json");
  const rooApi = fixture("roo-task/api_conversation_history.json");
  const rooUi = fixture("roo-task/ui_messages.json");

  test("baselines parse with calls (the fixtures are whole)", () => {
    expect(parseClineSession(clineApi, workCwd, clineUi).toolCalls).toBeGreaterThan(0);
    expect(parseRooSession(rooApi, workCwd, rooUi).toolCalls).toBeGreaterThan(0);
  });

  test("Cline: a truncated API file, a truncated, missing or binary UI file read without throwing", async () => {
    const cases: [string, string, string | undefined][] = [
      ["api cut in half", clineApi.slice(0, Math.floor(clineApi.length / 2)), clineUi],
      ["api cut mid-key", clineApi.slice(0, Math.floor(clineApi.length * 0.9)), clineUi],
      ["ui cut in half", clineApi, clineUi.slice(0, Math.floor(clineUi.length / 2))],
      ["ui missing", clineApi, undefined],
      ["ui binary junk", clineApi, utf8(BINARY_JUNK)],
      ["api empty, ui binary", "", utf8(BINARY_JUNK)],
    ];
    for (const [label, api, ui] of cases) {
      expectSafeSession(parseClineSession(api, workCwd, ui), `cline ${label}`);
      const dir = path.join(tmp, `cline-${++fileNo}`);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "api_conversation_history.json"), api);
      if (ui !== undefined) fs.writeFileSync(path.join(dir, "ui_messages.json"), ui);
      const loaded = await loadClineSession({ id: path.basename(dir), file: path.join(dir, "api_conversation_history.json"), modified: 0, agent: "cline" }, workCwd);
      expectSafeSession(loaded, `cline loader ${label}`);
    }
  });

  test("Roo Code: the same corrupt shapes read without throwing", () => {
    for (const [label, api, ui] of [
      ["api cut", rooApi.slice(0, Math.floor(rooApi.length / 2)), rooUi],
      ["ui cut", rooApi, rooUi.slice(0, Math.floor(rooUi.length / 2))],
      ["ui missing", rooApi, undefined],
      ["binary both", utf8(BINARY_JUNK), utf8(BINARY_JUNK)],
    ] as [string, string, string | undefined][]) {
      expectSafeSession(parseRooSession(api, workCwd, ui), `roo ${label}`);
    }
  });

  test("an older task file whose messages lack their usual fields still reads", () => {
    for (const [label, text, parse] of [
      ["cline", clineApi, (a: string, b?: string) => parseClineSession(a, workCwd, b)],
      ["roo", rooApi, (a: string, b?: string) => parseRooSession(a, workCwd, b)],
    ] as [string, string, (a: string, b?: string) => ParsedSession][]) {
      const objects = JSON.parse(text) as Record<string, unknown>[];
      const keys = [...new Set(objects.flatMap((o) => Object.keys(o)))];
      for (const key of keys) {
        for (const mode of ["removed", "null"] as const) {
          const mutated = objects.map((o) => {
            const copy = { ...o };
            if (mode === "removed") delete copy[key];
            else copy[key] = null;
            return copy;
          });
          expectSafeSession(parse(JSON.stringify(mutated)), `${label} ${key} ${mode}`);
        }
      }
      expectSafeSession(parse("[]"), `${label} empty array`);
      expectSafeSession(parse("{}"), `${label} empty object`);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Whole-file JSON transcripts: jcode snapshots, Zed threads, Aider history.

describe("whole-file transcripts (jcode, Zed, Aider): truncated JSON, older fields, other time formats", () => {
  test("jcode snapshot: empty, binary junk, truncated JSON, missing fields and numeric times", async () => {
    const snapshot = { id: "s1", created_at: "2026-12-20T10:00:00Z", updated_at: "2026-12-20T10:00:01Z", messages: [{ role: "user", content: "hi" }] };
    const text = JSON.stringify(snapshot);
    for (const [label, content] of [
      ["baseline", text],
      ["empty", ""],
      ["binary", utf8(BINARY_JUNK)],
      ["truncated half", text.slice(0, Math.floor(text.length / 2))],
      ["truncated last char", text.slice(0, -1)],
      ["null", "null"],
      ["array", "[]"],
      ["number", "42"],
    ] as [string, string][]) {
      expectSafeSession(parseJcodeSession(content, workCwd), `jcode ${label}`);
    }
    for (const key of Object.keys(snapshot)) {
      for (const mode of ["removed", "null"] as const) {
        const copy: Record<string, unknown> = { ...snapshot };
        if (mode === "removed") delete copy[key];
        else copy[key] = null;
        expectSafeSession(parseJcodeSession(JSON.stringify(copy), workCwd), `jcode ${key} ${mode}`);
      }
    }
    for (const time of [1766224800, 1766224800000, "2026-12-20", "2026-12-20 10:00:00", 0, -1, 1e20, null]) {
      expectSafeSession(parseJcodeSession(JSON.stringify({ ...snapshot, created_at: time, updated_at: time }), workCwd), `jcode time ${JSON.stringify(time)}`);
    }
    // A journal beside the snapshot that is binary or truncated does not break the snapshot.
    const snapshotFile = path.join(tmp, "jcode-junk", "s1.json");
    fs.mkdirSync(path.dirname(snapshotFile), { recursive: true });
    fs.writeFileSync(snapshotFile, text);
    fs.writeFileSync(path.join(path.dirname(snapshotFile), "s1.journal.jsonl"), Buffer.concat([BINARY_JUNK, Buffer.from("{\"broken\n")]));
    const withJournal = await loadJcodeSession({ id: "s1", file: snapshotFile, modified: 0, agent: "jcode" }, workCwd);
    expectSafeSession(withJournal, "jcode journal junk");
  });

  test("Zed thread: a thread with fields missing, another time format or junk values parses safely", () => {
    const thread = JSON.parse(fixture("zed-legacy-thread.json").replaceAll("/work/app", JSON.stringify(workCwd).slice(1, -1))) as Record<string, unknown>;
    const parse = (value: unknown): ParsedSession => {
      const parser = new ZedThread([workCwd], Date.UTC(2026, 11, 20));
      parser.thread(value as never);
      return parser.session;
    };
    expectSafeSession(parse(thread), "zed baseline");
    for (const value of [null, undefined, {}, [], 42, "x", { messages: [] }, { messages: [null, 1, "x", {}] }]) expectSafeSession(parse(value), `zed junk ${JSON.stringify(value)}`);
    for (const key of Object.keys(thread)) {
      const copy = { ...thread };
      delete copy[key];
      expectSafeSession(parse(copy), `zed without ${key}`);
    }
    for (const time of [1766224800, 1766224800000, "2026-12-20", null, 1e20]) expectSafeSession(parse({ ...thread, created_at: time, updated_at: time }), `zed time ${JSON.stringify(time)}`);
  });

  test("Aider history: empty, binary junk, a truncated last line and an older date format", () => {
    const history = "# aider chat started at 2026-12-20 10:00:00\n\n#### Fix it  \n> Applied edit to a.ts  \n";
    expect(parseAiderHistory(history, workCwd).length).toBe(1);
    expect(parseAiderHistory("", workCwd)).toEqual([]);
    expect(parseAiderHistory(utf8(BINARY_JUNK), workCwd)).toEqual([]);
    // A cut before the last command marker keeps the earlier entries.
    const cut = parseAiderHistory(history.slice(0, history.indexOf("#### Fix it") + 4), workCwd);
    expect(Array.isArray(cut)).toBe(true);
    // A header Aider does not write (a date only, or no time at all) is plain text before a section:
    // no session, nothing thrown; the full form Aider writes is the one that makes a session.
    expect(parseAiderHistory("# aider chat started at 2026-12-20 10:00:00\n\n#### Fix it  \n> Applied edit to a.ts  \n", workCwd).length).toBe(1);
    for (const header of ["# aider chat started at 2026-12-20", "# aider chat started at"]) {
      expect(parseAiderHistory(`${header}\n\n#### Fix it  \n> Applied edit to a.ts  \n`, workCwd)).toEqual([]);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Every other transcript reader (text and object/array shapes): degenerate input never throws.

describe("the remaining transcript readers: empty, binary junk, truncated JSON and junk shapes never throw", () => {
  const junk = utf8(BINARY_JUNK);
  const inputs = ["", junk, "{}", "[]", "null", "42", "\"text\"", '{"messages":[', '{"id":"a","created_at":1766224800,"updated_at":"2026-12-20","messages":[null,1,"x",{}]}', '{"role":"user","content":"hi"}\n{"role":"assistant","content":null}\n'];
  const textReaders: [string, (text: string) => ParsedSession | undefined][] = [
    ["codewhale", (t) => parseCodewhaleSession(t, workCwd)],
    ["deepcode", (t) => parseDeepCodeSession(t, workCwd)],
    ["devin", (t) => parseDevinLog(t, workCwd)],
    ["droid", (t) => parseDroidTranscript(t, workCwd)],
    ["freehand journal", (t) => parseFreeHandJournal(t, workCwd)],
    ["freehand transcript", (t) => parseFreeHandTranscript(t, workCwd)],
    ["kimi", (t) => parseKimiSession(t, workCwd)],
    ["omp", (t) => parseOmpSession(t, workCwd)],
    ["pi", (t) => parsePiSession(t, workCwd)],
    ["qwen", (t) => parseQwenSession(t, workCwd)],
    ["reasonix", (t) => parseReasonixSession(t, workCwd)],
    ["vibe", (t) => parseVibeSession(t, workCwd)],
  ];
  test("text readers", () => {
    for (const [name, parse] of textReaders) {
      for (const [i, input] of inputs.entries()) {
        let session: ParsedSession | undefined;
        expect(() => {
          session = parse(input);
        }, `${name} input ${i}`).not.toThrow();
        if (session) expectSafeSession(session, `${name} input ${i}`);
      }
    }
  });
  test("object and array readers (OpenHands events, Codebuff messages, FreeHand transcript data)", () => {
    const shapes: unknown[] = [null, undefined, {}, [], 42, "text", [null, 1, "x", {}], [{ role: "user", content: "hi" }], { messages: null }, { messages: [null, {}] }];
    for (const [i, value] of shapes.entries()) {
      let openhands: ParsedSession | undefined;
      expect(() => {
        openhands = parseOpenHandsSession(Array.isArray(value) ? value : [value], workCwd);
      }, `openhands shape ${i}`).not.toThrow();
      if (openhands) expectSafeSession(openhands, `openhands shape ${i}`);
      let codebuff: ParsedSession | undefined;
      expect(() => {
        codebuff = parseCodebuffSession(Array.isArray(value) ? value : [value], workCwd);
      }, `codebuff shape ${i}`).not.toThrow();
      if (codebuff) expectSafeSession(codebuff, `codebuff shape ${i}`);
      expect(() => parseFreeHandTranscript(value, workCwd), `freehand shape ${i}`).not.toThrow();
    }
  });
  test("missing and binary files through the remaining loaders", async () => {
    // A Crush session is a SQLite database: a damaged one reads as an empty session, or fails
    // with the plain sentence and never a raw SQLite error.
    let crush: ParsedSession | undefined;
    let crushMessage = "";
    try {
      crush = await loadSession({ id: "crush", file: writeTemp(Buffer.from("not a database")), modified: 0, agent: "crush", cwd: workCwd }, workCwd);
    } catch (error) {
      crushMessage = (error as Error).message;
    }
    if (crush) expectSafeSession(crush, "crush damaged database");
    else expect(crushMessage).toMatch(/^Session database could not be read \(.+\): it is damaged or could not be opened\./);
    expect(crushMessage).not.toMatch(/SQLITE|not a database|no such table/);
    // Any agent's loader on a file that vanished: an empty session, or one plain "Session file
    // not found" sentence — never a raw ENOENT.
    for (const agent of ["claude-code", "codex", "cursor", "gemini", "copilot", "qwen", "kimi", "droid", "devin", "jcode"] as const) {
      let session: ParsedSession | undefined;
      let message = "";
      try {
        session = await loadSession({ id: "gone", file: path.join(tmp, `gone-${agent}.jsonl`), modified: 0, agent, cwd: workCwd }, workCwd);
      } catch (error) {
        message = (error as Error).message;
      }
      if (session) {
        expectSafeSession(session, `${agent} vanished`);
        expect(session.toolCalls, agent).toBe(0);
      } else {
        expect(message, agent).toMatch(/^Session file not found: .+\. It was removed or moved before it could be read; run the command again\.$/);
      }
      expect(message, agent).not.toMatch(/ENOENT|    at /);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// A session file that disappears between the scan (listing) and the read.

describe("a session file that disappears between scan and read", () => {
  const cwd = path.join(tmp, "vanish", "repo");
  const config = path.join(tmp, "vanish", "claude");
  const folder = path.join(config, "projects", cwd.replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(folder, { recursive: true });
  fs.mkdirSync(cwd, { recursive: true });
  const env = { ...ENV, CLAUDE_CONFIG_DIR: config };
  const lines = [
    JSON.stringify({ type: "user", cwd, sessionId: "vanish-1", timestamp: "2026-12-20T10:00:00Z", message: { role: "user", content: "fix the bug" } }),
    JSON.stringify({ type: "assistant", cwd, sessionId: "vanish-1", timestamp: "2026-12-20T10:01:00Z", message: { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "Write", input: { file_path: path.join(cwd, "a.ts"), content: "x\n" } }] } }),
  ].join("\n") + "\n";

  test("listed, then removed: loadSession and runRecap give one plain sentence, not Node's ENOENT", async () => {
    const file = path.join(folder, "vanish-1.jsonl");
    fs.writeFileSync(file, lines);
    const found = await findClaudeSessions([cwd], env);
    expect(found.length).toBe(1);
    expect(found[0]!.file).toBe(file);
    fs.rmSync(file); // the agent pruned it between the scan and the read
    const session = found[0]!;
    for (const withAgent of [session, { ...session, agent: undefined }]) {
      let message = "";
      try {
        await loadSession(withAgent, cwd);
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toMatch(/^Session file not found: .+\. It was removed or moved before it could be read; run the command again\.$/);
      expect(message).not.toMatch(/ENOENT|no such file|    at /);
    }
    // The recap path: the same sentence through runRecap (CLI `recap`, `export`, the browser view).
    const store = await AtlasStore.create(cwd, { allowAnyPath: true });
    let recapMessage = "";
    try {
      await runRecap(store, [cwd], { session }, false);
    } catch (error) {
      recapMessage = (error as Error).message;
    }
    expect(recapMessage).toMatch(/^Session file not found: .+\. It was removed or moved before it could be read; run the command again\.$/);
  });

  test("a damaged or empty session database is one plain sentence, not a raw SQLite error", async () => {
    for (const agent of ["opencode", "kilo", "mimocode"] as const) {
      for (const [label, content] of [
        ["junk", Buffer.from("not a database at all")],
        ["empty", ""],
        ["missing", undefined],
      ] as [string, string | Buffer | undefined][]) {
        const file = content === undefined ? path.join(tmp, `gone-${++fileNo}.sqlite`) : writeTemp(content);
        let message = "";
        try {
          await loadSession({ id: "db", file, modified: 0, agent, cwd: workCwd }, workCwd);
        } catch (error) {
          message = (error as Error).message;
        }
        expect(message, `${agent} ${label}`).toMatch(/^Session database could not be read \(.+\): it is damaged or could not be opened\. Run the command again, or pick another session\.$/);
        expect(message, `${agent} ${label}`).not.toMatch(/SQLITE|not a database|no such table|unable to open/);
      }
    }
  });

  test("vibe-atlas recap --session on a missing path says Session file not found, without a stack", () => {
    const run = runCli(["recap", "--session", path.join(folder, "never-existed.jsonl")]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("Session file not found");
    expect(run.stderr).not.toMatch(/ENOENT|    at /);
  }, 30_000);
});

// ---------------------------------------------------------------------------------------------
// Export JSON: truncated, hand-edited, older versions; and the atomic document writers.

describe("import: truncated, hand-edited and older-version export JSON", () => {
  const repo = path.join(tmp, "proj");
  const config = path.join(tmp, "claude-proj");
  const folder = path.join(config, "projects", repo.replace(/[^A-Za-z0-9]/g, "-"));
  const env = { ...ENV, CLAUDE_CONFIG_DIR: config };
  fs.mkdirSync(folder, { recursive: true });
  fs.mkdirSync(path.join(repo, "src"), { recursive: true });
  fs.writeFileSync(path.join(repo, "src", "a.ts"), "export const a = 1;\n");
  const at = (m: number) => new Date(Date.UTC(2026, 11, 20, 10, m, 0)).toISOString();
  const toolCall = (session: string, id: string, name: string, input: object, m: number) => [
    JSON.stringify({ type: "assistant", cwd: repo, sessionId: session, timestamp: at(m), message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] } }),
    JSON.stringify({ type: "user", cwd: repo, sessionId: session, timestamp: at(m + 1), message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] } }),
  ];
  const prompt = (session: string, text: string, m: number) => JSON.stringify({ type: "user", cwd: repo, sessionId: session, timestamp: at(m), message: { role: "user", content: text } });
  fs.writeFileSync(
    path.join(folder, "aaaa1111.jsonl"),
    [prompt("aaaa1111", "fix a.ts", 0), ...toolCall("aaaa1111", "t1", "Edit", { file_path: path.join(repo, "src", "a.ts"), old_string: "1", new_string: "2" }, 2)].join("\n") + "\n",
  );
  fs.writeFileSync(
    path.join(folder, "bbbb2222.jsonl"),
    [prompt("bbbb2222", "another attempt", 5), ...toolCall("bbbb2222", "t2", "Edit", { file_path: path.join(repo, "src", "a.ts"), old_string: "1", new_string: "3" }, 6)].join("\n") + "\n",
  );
  const runIn = (args: string[]) => {
    const res = spawnSync(process.execPath, [CLI, ...args], { env, encoding: "utf8", cwd: tmp, timeout: 90_000 });
    return { status: res.status, stdout: res.stdout ?? "", stderr: res.stderr ?? "" };
  };
  const exported = runIn(["export", "latest", "--folder", repo, "--json"]);
  const compared = runIn(["compare-sessions", "aaaa1111", "bbbb2222", "--folder", repo, "--json"]);
  const sessionText = exported.stdout.trimEnd();
  const comparisonText = compared.stdout.trimEnd();
  test("the real exports this suite mutates are valid documents", () => {
    expect(exported.status, exported.stderr).toBe(0);
    expect(compared.status, compared.stderr).toBe(0);
    expect(JSON.parse(sessionText)).toMatchObject({ kind: "session", version: 1, folder: "proj" });
    expect(JSON.parse(comparisonText)).toMatchObject({ a: { id: "aaaa1111" }, b: { id: "bbbb2222" } });
  });

  test("a truncated export JSON is one line, exits 1 and leaves an existing target untouched", () => {
    for (const [label, text] of [
      ["session 25%", sessionText.slice(0, Math.floor(sessionText.length * 0.25))],
      ["session 50%", sessionText.slice(0, Math.floor(sessionText.length * 0.5))],
      ["session 99%", sessionText.slice(0, Math.floor(sessionText.length * 0.99))],
      ["session one char short", sessionText.slice(0, -1)],
      ["comparison 50%", comparisonText.slice(0, Math.floor(comparisonText.length * 0.5))],
      ["comparison one char short", comparisonText.slice(0, -1)],
      ["header only", '{"kind":"session","version":1,'],
    ] as [string, string][]) {
      const source = writeTemp(text, `truncated-${++fileNo}.json`);
      const dir = path.join(tmp, "import-truncated");
      fs.mkdirSync(dir, { recursive: true });
      const target = path.join(dir, "existing.html");
      fs.writeFileSync(target, "SENTINEL");
      const run = runIn(["import", source, "--html", target]);
      expect(run.status, label).toBe(1);
      expect(run.stderr.split("\n").filter(Boolean).length, label).toBe(1);
      expect(run.stderr, label).toContain("Not valid JSON");
      expect(run.stderr, label).not.toMatch(/TypeError|RangeError|    at /);
      expect(fs.readFileSync(target, "utf8"), label).toBe("SENTINEL");
      expect(fs.readdirSync(dir).sort(), label).toEqual(["existing.html"]);
    }
  }, 60_000);

  test("an older export version (0, missing, a string, a fraction, null) is refused cleanly, writing nothing", () => {
    const doc = JSON.parse(sessionText) as Record<string, unknown>;
    for (const version of [0, undefined, "1", 1.5, null, -1]) {
      const copy = { ...doc };
      if (version === undefined) delete copy.version;
      else copy.version = version;
      const source = writeTemp(JSON.stringify(copy), `version-${++fileNo}.json`);
      const dir = path.join(tmp, "import-older");
      fs.mkdirSync(dir, { recursive: true });
      const target = path.join(dir, "older.html");
      fs.writeFileSync(target, "SENTINEL");
      const run = runIn(["import", source, "--html", target]);
      expect(run.status, `version ${String(version)}`).toBe(1);
      expect(run.stderr, `version ${String(version)}`).toContain("Unsupported export document version");
      expect(run.stderr, `version ${String(version)}`).toContain("reads version 1");
      expect(run.stderr.split("\n").filter(Boolean).length, `version ${String(version)}`).toBe(1);
      expect(fs.readFileSync(target, "utf8"), `version ${String(version)}`).toBe("SENTINEL");
      expect(fs.readdirSync(dir).sort(), `version ${String(version)}`).toEqual(["older.html"]);
    }
  }, 60_000);

  test("a hand-edited export JSON (a field removed, retyped or given another kind) names the field and writes nothing", () => {
    const edits: [string, (d: Record<string, any>) => void, RegExp][] = [
      ["title removed", (d) => delete d.title, /title must be a string \(it is missing\)/],
      ["folder retyped", (d) => (d.folder = 42), /folder must be a string \(it is a number\)/],
      ["generatedAt retyped", (d) => (d.generatedAt = "yesterday"), /generatedAt must be a finite number/],
      ["kind changed", (d) => (d.kind = "report"), /kind must be "session" or "overview"/],
      ["session removed", (d) => delete d.session, /session must be an object/],
      ["edited retyped", (d) => (d.edited = "src/a.ts"), /edited must be an array/],
    ];
    for (const [label, mutate, expected] of edits) {
      const copy = JSON.parse(sessionText);
      mutate(copy);
      const source = writeTemp(JSON.stringify(copy), `hand-${++fileNo}.json`);
      const dir = path.join(tmp, "import-hand");
      fs.mkdirSync(dir, { recursive: true });
      const target = path.join(dir, "hand.html");
      fs.writeFileSync(target, "SENTINEL");
      const run = runIn(["import", source, "--html", target]);
      expect(run.status, label).toBe(1);
      expect(run.stderr, label).toMatch(/Not a Vibe Atlas export document|Not a valid export document/);
      expect(run.stderr, label).toMatch(expected);
      expect(run.stderr.split("\n").filter(Boolean).length, label).toBe(1);
      expect(fs.readFileSync(target, "utf8"), label).toBe("SENTINEL");
      expect(fs.readdirSync(dir).sort(), label).toEqual(["hand.html"]);
    }
    // A comparison with a hand-edited side is refused the same way.
    const cmp = JSON.parse(comparisonText);
    cmp.a.commands = "many";
    const handDir = path.join(tmp, "import-hand-cmp");
    fs.mkdirSync(handDir, { recursive: true });
    const run = runIn(["import", writeTemp(JSON.stringify(cmp), `hand-cmp-${++fileNo}.json`), "--md", path.join(handDir, "hand.md")]);
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/Not a valid session comparison: a\.commands must be a finite number/);
    expect(fs.existsSync(path.join(handDir, "hand.md"))).toBe(false);
    expect(fs.readdirSync(handDir)).toEqual([]);
  }, 60_000);

  test("a valid import writes the whole document, matches the direct render, and leaves no temporary file", () => {
    const dir = path.join(tmp, "clean-out");
    fs.mkdirSync(dir, { recursive: true });
    const source = writeTemp(sessionText, `clean-${++fileNo}.json`);
    const run = runIn(["import", source, "--html", path.join(dir, "via-import.html")]);
    expect(run.status, run.stderr).toBe(0);
    const direct = runIn(["export", "latest", "--folder", repo, "--html", path.join(dir, "direct.html")]);
    expect(direct.status, direct.stderr).toBe(0);
    expect(fs.readFileSync(path.join(dir, "via-import.html"), "utf8")).toBe(fs.readFileSync(path.join(dir, "direct.html"), "utf8"));
    const html = fs.readFileSync(path.join(dir, "via-import.html"), "utf8");
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).not.toContain("<script");
    // Only the two documents asked for: the temporary file was renamed into place.
    expect(fs.readdirSync(dir).filter((n) => n.includes(".tmp") || n.includes(".vibe-atlas-"))).toEqual([]);
    // The comparison: import re-renders the same pages as compare-sessions --html / --md.
    const cmpSource = writeTemp(comparisonText, `clean-cmp-${++fileNo}.json`);
    for (const [flag, ext] of [["--html", "html"], ["--md", "md"]] as const) {
      const via = path.join(dir, `cmp-via-import.${ext}`);
      const directCmp = path.join(dir, `cmp-direct.${ext}`);
      const arg = ["compare-sessions", "aaaa1111", "bbbb2222", "--folder", repo, ...(flag === "--html" ? ["--html", directCmp] : ["--md", directCmp])];
      expect(runIn(arg).status).toBe(0);
      const imported = runIn(["import", cmpSource, flag, via]);
      expect(imported.status, imported.stderr).toBe(0);
      expect(fs.readFileSync(via, "utf8")).toBe(fs.readFileSync(directCmp, "utf8"));
    }
    expect(fs.readdirSync(dir).filter((n) => n.includes(".tmp") || n.includes(".vibe-atlas-"))).toEqual([]);
  }, 60_000);

  test("an existing target keeps its permissions when rewritten", () => {
    if (process.platform === "win32") return;
    const dir = path.join(tmp, "mode-out");
    fs.mkdirSync(dir, { recursive: true });
    const target = path.join(dir, "private.html");
    fs.writeFileSync(target, "OLD");
    fs.chmodSync(target, 0o600);
    const run = runIn(["import", writeTemp(sessionText, `mode-${++fileNo}.json`), "--html", target]);
    expect(run.status, run.stderr).toBe(0);
    expect(fs.statSync(target).mode & 0o777).toBe(0o600);
    expect(fs.readFileSync(target, "utf8").startsWith("<!doctype html>")).toBe(true);
  }, 30_000);
});

describe("atomic writers: a failed document write never touches an existing target and leaves no temp file", () => {
  // A folder that cannot be written to (read-only), holding an existing file that can be: with a
  // direct write the old file is overwritten; with write-then-rename the new temp file cannot be
  // created, so the command fails plainly and the existing file is left exactly as it was.
  const win = process.platform === "win32";
  const doc = writeTemp(JSON.stringify({ hello: "world" }), "not-a-document.json");

  test("import --html / --md into a read-only folder leaves the existing target untouched and says permission denied", () => {
    if (win) return;
    for (const ext of ["html", "md"]) {
      const ro = path.join(tmp, "ro", ext);
      fs.mkdirSync(ro, { recursive: true });
      const target = path.join(ro, `out.${ext}`);
      try {
        fs.writeFileSync(target, "SENTINEL");
        fs.chmodSync(target, 0o644);
        fs.chmodSync(ro, 0o555);
        // A valid document: the write itself is what fails, not the parse.
        const valid = writeTemp(JSON.stringify(sessionDoc()), `ro-${++fileNo}.json`);
        const run = runCli(["import", valid, ext === "html" ? "--html" : "--md", target]);
        expect(run.status, ext).toBe(1);
        expect(run.stderr, ext).toContain(`Cannot write ${target}: permission denied. Choose a file you can write.`);
        expect(run.stderr, ext).not.toMatch(/EACCES|EPERM|    at /);
        expect(run.stderr.split("\n").filter(Boolean).length, ext).toBe(1);
        expect(fs.readFileSync(target, "utf8"), ext).toBe("SENTINEL");
        expect(fs.readdirSync(ro), ext).toEqual([`out.${ext}`]);
      } finally {
        fs.chmodSync(ro, 0o755);
      }
    }
    const ro = path.join(tmp, "ro", "html");
    // A parsed document that is not one of ours fails before any write: the target is kept too.
    const target = path.join(ro, "out.html");
    fs.writeFileSync(target, "SENTINEL");
    const run = runCli(["import", doc, "--html", target]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("Not a Vibe Atlas JSON export this command can read");
    expect(fs.readFileSync(target, "utf8")).toBe("SENTINEL");
    expect(fs.readdirSync(ro)).toEqual(["out.html"]);
  }, 30_000);

  test("a folder target, a missing folder and a missing document are plain one-line errors without stray files", () => {
    const dir = path.join(tmp, "writer-errs");
    fs.mkdirSync(dir, { recursive: true });
    const valid = writeTemp(JSON.stringify(sessionDoc()), `err-${++fileNo}.json`);
    const folder = path.join(dir, "a-folder");
    fs.mkdirSync(folder);
    const folderRun = runCli(["import", valid, "--html", folder]);
    expect(folderRun.status).toBe(1);
    expect(folderRun.stderr).toContain("Cannot write ");
    expect(folderRun.stderr).toContain("that is a folder. Name a file, such as report.html.");
    expect(fs.readdirSync(folder)).toEqual([]);
    const missingDir = runCli(["import", valid, "--md", path.join(dir, "no-such-folder", "out.md")]);
    expect(missingDir.status).toBe(1);
    expect(missingDir.stderr).toContain("there is no folder with that name");
    expect(fs.readdirSync(dir).filter((n) => n.includes(".tmp"))).toEqual([]);
    const missingDoc = runCli(["import", path.join(dir, "gone.json"), "--html", path.join(dir, "out.html")]);
    expect(missingDoc.status).toBe(1);
    expect(missingDoc.stderr).toContain("Import file not found");
    expect(fs.existsSync(path.join(dir, "out.html"))).toBe(false);
  }, 60_000);
});

/** A minimal valid session export document (the shape `export --json` writes). */
function sessionDoc(): Record<string, unknown> {
  return {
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
  };
}
