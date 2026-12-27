import { afterAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { amazonQTime } from "../src/amazon-q-session.ts";
import { parseClaudeTranscript } from "../src/session-recap.ts";
import { parseClineSession } from "../src/cline-session.ts";
import { parseCodexTranscript, loadCodexSession } from "../src/codex-session.ts";
import { parseCopilotSession, loadCopilotSession } from "../src/copilot-session.ts";
import { parseCursorTranscript, loadCursorSession } from "../src/cursor-session.ts";
import { forgeTime } from "../src/forge-session.ts";
import { parseGeminiSession, loadGeminiSession } from "../src/gemini-session.ts";
import { gooseTime } from "../src/goose-session.ts";
import { parseJcodeSession } from "../src/jcode-session.ts";
import { parsePiSession } from "../src/pi-session.ts";
import { parseReasonixSession } from "../src/reasonix-session.ts";
import { parseRooSession } from "../src/roo-session.ts";
import { exportHtml } from "../src/recap-export.ts";
import { listSessions, sessionsText, shortText, sliceText } from "../src/session-list.ts";
import { parseAiderHistory } from "../src/aider-session.ts";
import { buildRecap, findClaudeSessions, forEachLine, forEachLineBytes, loadClaudeSession, sanitizeTimes, stripBom, validTime, type Agent } from "../src/session-recap.ts";
import { searchHtml, searchMarkdown, searchSessions, searchText, snippetAround } from "../src/session-search.ts";
import { agentOfFile } from "../src/sessions.ts";
import { replayLog } from "../src/vscode-chat-session.ts";
import { removeTempDir } from "./support/tmp.ts";

const FIX = path.join(import.meta.dir, "fixtures");
const fixture = (name: string): string => fs.readFileSync(path.join(FIX, name), "utf8");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-parsers-hardening-"));
afterAll(() => removeTempDir(tmp));

/** A string with no lone surrogate (a cut through a surrogate pair leaves one). */
const hasLoneSurrogate = (text: string): boolean => /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(text);

function write(name: string, content: string | Buffer): string {
  const file = path.join(tmp, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}

const claudeLine = (cwd: string, at: string) => JSON.stringify({ type: "user", message: { content: "find needle here" }, timestamp: at, cwd });

describe("UTF-8 byte order mark", () => {
  test("forEachLineBytes and forEachLine drop a leading BOM from the first line only", async () => {
    const file = write("bom-lines.jsonl", "\uFEFF{\"a\":1}\n{\"b\":\uFEFF}\n");
    const bytes: string[] = [];
    await forEachLineBytes(file, (line) => void bytes.push(line.toString("utf8")));
    expect(bytes).toEqual(['{"a":1}', '{"b":\uFEFF}']);
    const lines: string[] = [];
    await forEachLine(file, (line) => void lines.push(line));
    expect(lines).toEqual(['{"a":1}', '{"b":\uFEFF}']);
    // A file of a BOM and nothing else is one empty line; a BOM in the middle of the first line is kept.
    const only: string[] = [];
    await forEachLine(write("bom-only.jsonl", "\uFEFF"), (line) => void only.push(line));
    expect(only).toEqual([""]);
    const middle: string[] = [];
    await forEachLine(write("bom-middle.jsonl", "a\uFEFFb\n"), (line) => void middle.push(line));
    expect(middle).toEqual(["a\uFEFFb"]);
    expect(stripBom("\uFEFFx")).toBe("x");
    expect(stripBom("x\uFEFF")).toBe("x\uFEFF");
    expect(stripBom("")).toBe("");
  });

  test("BOM-prefixed transcripts parse with the same calls, touches and times", () => {
    const cwd = path.join(tmp, "bom-parse");
    const cases: [string, string, (t: string) => { toolCalls: number; touches: unknown[]; start?: number; end?: number; id?: string }][] = [
      ["claude-bash-failed-test.jsonl", fixture("claude-bash-failed-test.jsonl"), (t) => parseClaudeTranscript(t, cwd)],
      ["codex-exec-failed-test.jsonl", fixture("codex-exec-failed-test.jsonl"), (t) => parseCodexTranscript(t, cwd)],
      ["cursor-agent-session.jsonl", fixture("cursor-agent-session.jsonl"), (t) => parseCursorTranscript(t, cwd)],
      ["copilot-cli-session.jsonl", fixture("copilot-cli-session.jsonl"), (t) => parseCopilotSession(t, cwd)],
      ["gemini-cli-session.jsonl", fixture("gemini-cli-session.jsonl"), (t) => parseGeminiSession(t, cwd)],
    ];
    for (const [name, text, parse] of cases) {
      const plain = parse(text);
      const bom = parse(`\uFEFF${text}`);
      expect(plain.toolCalls).toBeGreaterThan(0);
      expect({ name, calls: bom.toolCalls, touches: bom.touches.length, start: bom.start, end: bom.end, id: bom.id }).toEqual({
        name,
        calls: plain.toolCalls,
        touches: plain.touches.length,
        start: plain.start,
        end: plain.end,
        id: plain.id,
      });
    }
    // Aider's markdown history and the two JSON task files too.
    const aider = '# aider chat started at 2026-12-20 10:00:00\n\n#### Fix it  \n> Applied edit to a.ts  \n';
    expect(parseAiderHistory(aider, cwd).length).toBe(1);
    expect(parseAiderHistory(`\uFEFF${aider}`, cwd).length).toBe(1);
    const clineApi = fs.readFileSync(path.join(FIX, "cline-task", "api_conversation_history.json"), "utf8");
    const clineUi = fs.readFileSync(path.join(FIX, "cline-task", "ui_messages.json"), "utf8");
    const clinePlain = parseClineSession(clineApi, cwd, clineUi);
    const clineBom = parseClineSession(`\uFEFF${clineApi}`, cwd, `\uFEFF${clineUi}`);
    expect(clinePlain.toolCalls).toBeGreaterThan(0);
    expect(clineBom.toolCalls).toBe(clinePlain.toolCalls);
    expect(clineBom.touches.length).toBe(clinePlain.touches.length);
    const rooApi = fs.readFileSync(path.join(FIX, "roo-task", "api_conversation_history.json"), "utf8");
    const rooUi = fs.readFileSync(path.join(FIX, "roo-task", "ui_messages.json"), "utf8");
    expect(parseRooSession(rooApi, cwd, rooUi).toolCalls).toBeGreaterThan(0);
    expect(parseRooSession(`\uFEFF${rooApi}`, cwd, `\uFEFF${rooUi}`).toolCalls).toBe(parseRooSession(rooApi, cwd, rooUi).toolCalls);
    // VS Code's replay log (a JSONL of patches) and a jcode snapshot (a whole JSON object).
    const log = '{"kind":0,"v":{"requests":[]}}\n';
    expect(replayLog(`\uFEFF${log}`)).toEqual(replayLog(log));
    const snapshot = { id: "s1", created_at: "2026-12-20T10:00:00Z", updated_at: "2026-12-20T10:00:01Z", messages: [] };
    expect(parseJcodeSession(`\uFEFF${JSON.stringify(snapshot)}`, cwd).id).toBe(parseJcodeSession(JSON.stringify(snapshot), cwd).id);
  });

  test("a Cursor transcript whose first line is larger than the head buffer is still detected and read", async () => {
    const cwd = path.join(tmp, "huge-cursor");
    const first = JSON.stringify({ role: "user", message: { content: [{ type: "text", text: "<user_query>big</user_query>" + "x".repeat(300_000) }] } });
    const rest = fixture("cursor-agent-session.jsonl").split("\n").slice(1).join("\n");
    const file = write("cursor-huge-first.jsonl", `${first}\n${rest}`);
    expect(await agentOfFile(file, { HOME: tmp })).toBe("cursor");
    const parsed = await loadCursorSession({ id: "h", file, modified: 0, agent: "cursor" }, cwd);
    expect(parsed.toolCalls).toBe(parseCursorTranscript(fixture("cursor-agent-session.jsonl"), cwd).toolCalls);
  });

  test("BOM-prefixed files are detected as their agent, and load the same through every streaming reader", async () => {
    const cwd = path.join(tmp, "bom-load");
    const cases: [string, Agent, string, (s: any, cwd: string) => Promise<{ toolCalls: number; touches: unknown[]; start?: number }>][] = [
      ["claude-bash-failed-test.jsonl", "claude-code", "claude", (s, c) => loadClaudeSession(s, c)],
      ["codex-exec-failed-test.jsonl", "codex", "codex", (s, c) => loadCodexSession(s, c)],
      ["cursor-agent-session.jsonl", "cursor", "cursor", (s, c) => loadCursorSession(s, c)],
      ["copilot-cli-session.jsonl", "copilot", "copilot", (s, c) => loadCopilotSession(s, c)],
      ["gemini-cli-session.jsonl", "gemini", "gemini", (s, c) => loadGeminiSession(s, c)],
    ];
    for (const [name, agent, kind, load] of cases) {
      const text = fixture(name);
      const plainFile = write(`plain-${name}`, text);
      const bomFile = write(`bom-${name}`, `\uFEFF${text}`);
      expect(await agentOfFile(bomFile, { HOME: tmp })).toBe(agent);
      const plain = await load({ id: "p", file: plainFile, modified: 0, agent: kind }, cwd);
      const bom = await load({ id: "p", file: bomFile, modified: 0, agent: kind }, cwd);
      expect({ name, calls: bom.toolCalls, touches: bom.touches.length, start: bom.start }).toEqual({ name, calls: plain.toolCalls, touches: plain.touches.length, start: plain.start });
      expect(bom.toolCalls).toBeGreaterThan(0);
    }
  });
});

describe("timestamps outside what a Date can represent", () => {
  test("validTime keeps the Date range and drops the rest", () => {
    expect(validTime(0)).toBe(0);
    expect(validTime(8.64e15)).toBe(8.64e15);
    expect(validTime(-8.64e15)).toBe(-8.64e15);
    expect(validTime(8.64e15 + 1)).toBeUndefined();
    expect(validTime(-8.64e15 - 1)).toBeUndefined();
    expect(validTime(1e20)).toBeUndefined();
    expect(validTime(NaN)).toBeUndefined();
    expect(validTime(Infinity)).toBeUndefined();
    expect(validTime(undefined)).toBeUndefined();
  });

  test("numeric time readers refuse out-of-range values", () => {
    expect(amazonQTime(1e20)).toBeUndefined();
    expect(amazonQTime("100000000000000000000")).toBeUndefined();
    expect(amazonQTime(1_797_757_200_000)).toBe(1_797_757_200_000);
    expect(gooseTime(1e20)).toBeUndefined();
    expect(gooseTime(1_797_757_200)).toBe(1_797_757_200_000);
    expect(forgeTime(1e20)).toBeUndefined();
    expect(forgeTime(1_797_757_200)).toBe(1_797_757_200_000);
  });

  test("a transcript with an out-of-range numeric timestamp parses without those times and exports without throwing", () => {
    const cwd = path.join(tmp, "bad-time");
    fs.mkdirSync(cwd, { recursive: true });
    const reasonix = parseReasonixSession(
      JSON.stringify({ role: "user", content: "hi", createdAt: 1e20 }) + "\n" + JSON.stringify({ role: "assistant", content: "", createdAt: 1e20, tool_calls: [{ id: "c1", name: "edit_file", arguments: JSON.stringify({ path: "a.ts", old_string: "a", new_string: "b" }) }] }) + "\n",
      cwd,
    );
    expect(reasonix.start).toBeUndefined();
    expect(reasonix.end).toBeUndefined();
    expect(reasonix.touches[0]?.at).toBeUndefined();
    expect(() => exportHtml(buildRecap(reasonix, [cwd]), null)).not.toThrow();
    const pi = parsePiSession(JSON.stringify({ type: "message", message: { role: "user", content: "hi", timestamp: 1e20 } }) + "\n", cwd);
    expect(pi.start).toBeUndefined();
    expect(pi.end).toBeUndefined();
    expect(() => exportHtml(buildRecap(pi, [cwd]), null)).not.toThrow();
    // The dispatcher's last line of defence, for any reader.
    const bad = sanitizeTimes({ id: "x", toolCalls: 1, subagents: 0, touches: [{ tool: "Edit", kind: "edit", paths: [path.join(cwd, "a.ts")], added: 1, removed: 0, at: 1e20 }], start: 1e20, end: -1e20, firstPrompt: 1e20, firstCall: 1e20 });
    expect(bad.start).toBeUndefined();
    expect(bad.end).toBeUndefined();
    expect(bad.firstPrompt).toBeUndefined();
    expect(bad.firstCall).toBeUndefined();
    expect(bad.touches[0]?.at).toBeUndefined();
  });
});

describe("malformed JSONL, huge lines, truncated and empty files", () => {
  const cwd = path.join(tmp, "malformed");
  const FIXTURES: [string, string, (t: string) => { toolCalls: number; touches: unknown[] }][] = [
    ["claude", "claude-bash-failed-test.jsonl", (t) => parseClaudeTranscript(t, cwd)],
    ["codex", "codex-exec-failed-test.jsonl", (t) => parseCodexTranscript(t, cwd)],
    ["cursor", "cursor-agent-session.jsonl", (t) => parseCursorTranscript(t, cwd)],
    ["copilot", "copilot-cli-session.jsonl", (t) => parseCopilotSession(t, cwd)],
    ["gemini", "gemini-cli-session.jsonl", (t) => parseGeminiSession(t, cwd)],
  ];

  test("truncating a transcript at any line keeps what came before and never throws", () => {
    for (const [name, file, parse] of FIXTURES) {
      const text = fixture(file);
      const full = parse(text);
      const lines = text.split("\n");
      let last = 0;
      for (let k = 1; k <= lines.length; k++) {
        const part = parse(lines.slice(0, k).join("\n"));
        expect(part.toolCalls, `${name} @${k}`).toBeGreaterThanOrEqual(last);
        expect(part.toolCalls, `${name} @${k}`).toBeLessThanOrEqual(full.toolCalls);
        expect(part.touches.length).toBeLessThanOrEqual(full.touches.length);
        last = part.toolCalls;
      }
      // A line cut in the middle (no closing brace, no newline) is skipped, not counted.
      const midCut = parse(text.slice(0, text.lastIndexOf("\n") + 1 + Math.floor((text.length - text.lastIndexOf("\n")) / 2)));
      expect(midCut.toolCalls).toBeLessThanOrEqual(full.toolCalls);
    }
    const oneCall = JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "a", name: "Read", input: { file_path: "/work/app/a.ts" } }] }, timestamp: "2026-12-20T10:00:00Z", cwd }) + "\n";
    const cut = oneCall + oneCall.slice(0, 40);
    expect(parseClaudeTranscript(cut, cwd).toolCalls).toBe(1);
  });

  test("garbage lines mixed with good ones are skipped; empty and non-JSON files give an empty session", async () => {
    for (const [name, file, parse] of FIXTURES) {
      const text = fixture(file);
      const full = parse(text);
      const dirty = ["{bad json", "null", "[]", "42", '"text"', "{\"type\":123}", "\u0000", ""].join("\n") + "\n" + text + "\n{truncated";
      const parsed = parse(dirty);
      expect({ name, calls: parsed.toolCalls, touches: parsed.touches.length }).toEqual({ name, calls: full.toolCalls, touches: full.touches.length });
      const empty = parse("");
      expect({ name, calls: empty.toolCalls, touches: empty.touches.length }).toEqual({ name, calls: 0, touches: 0 });
    }
    const emptyFile = write("empty.jsonl", "");
    for (const [name, load] of [
      ["claude", (s: any) => loadClaudeSession(s, cwd)],
      ["codex", (s: any) => loadCodexSession(s, cwd)],
      ["cursor", (s: any) => loadCursorSession(s, cwd)],
      ["copilot", (s: any) => loadCopilotSession(s, cwd)],
      ["gemini", (s: any) => loadGeminiSession(s, cwd)],
    ] as [string, (s: any) => Promise<{ toolCalls: number; touches: unknown[] }>][]) {
      const parsed = await load({ id: "e", file: emptyFile, modified: 0 });
      expect({ name, calls: parsed.toolCalls, touches: parsed.touches.length }).toEqual({ name, calls: 0, touches: 0 });
    }
  });

  test("a multi-megabyte line before, inside or after a transcript changes no count (held in memory or streamed)", async () => {
    const big = JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "nope", content: "x".repeat(3_000_000) }] }, text: "y".repeat(3_000_000) });
    const loaders: Record<string, (s: any, c: string) => Promise<{ toolCalls: number; touches: unknown[] }>> = {
      claude: (s, c) => loadClaudeSession(s, c),
      codex: (s, c) => loadCodexSession(s, c),
      cursor: (s, c) => loadCursorSession(s, c),
      copilot: (s, c) => loadCopilotSession(s, c),
      gemini: (s, c) => loadGeminiSession(s, c),
    };
    for (const [name, file, parse] of FIXTURES) {
      const text = fixture(file);
      const full = parse(text);
      const lines = text.split("\n");
      const middle = Math.ceil(lines.length / 2);
      const variants = [`${big}\n${text}`, `${lines.slice(0, middle).join("\n")}\n${big}\n${lines.slice(middle).join("\n")}`, `${text}\n${big}`];
      for (const [i, dirty] of variants.entries()) {
        const parsed = parse(dirty);
        expect({ name, calls: parsed.toolCalls, touches: parsed.touches.length }).toEqual({ name, calls: full.toolCalls, touches: full.touches.length });
        const streamed = await loaders[name]!({ id: "big", file: write(`huge-${i}-${file}`, dirty), modified: 0 }, cwd);
        expect({ name, calls: streamed.toolCalls, touches: streamed.touches.length }).toEqual({ name, calls: full.toolCalls, touches: full.touches.length });
      }
    }
  }, 30_000);

  test("CRLF line endings and invalid UTF-8 bytes do not change the counts", async () => {
    for (const [name, file, parse] of FIXTURES) {
      const text = fixture(file);
      const full = parse(text);
      const crlf = parse(text.replace(/\n/g, "\r\n"));
      expect({ name, calls: crlf.toolCalls, touches: crlf.touches.length }).toEqual({ name, calls: full.toolCalls, touches: full.touches.length });
      const bad = write(`bad-utf8-${name}.jsonl`, Buffer.concat([Buffer.from(JSON.stringify({ type: "user", message: { content: "x" }, cwd }) + "\n"), Buffer.from([0xff, 0xfe, 0xc3, 0x28, 0x80, 0x0a]), Buffer.from(text)]));
      const loaded = await (name === "claude" ? loadClaudeSession : name === "codex" ? loadCodexSession : name === "cursor" ? loadCursorSession : name === "copilot" ? loadCopilotSession : loadGeminiSession)({ id: "u", file: bad, modified: 0 }, cwd);
      expect({ name, calls: loaded.toolCalls, touches: loaded.touches.length }).toEqual({ name, calls: full.toolCalls, touches: full.touches.length });
    }
  });
});

describe("missing, unreadable and corrupt sessions while listing or searching", () => {
  const root = path.join(tmp, "bulk");
  const goodFile = write("bulk/good.jsonl", claudeLine(root, "2026-12-20T10:00:00Z") + "\n" + JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "c1", name: "Write", input: { file_path: path.join(root, "a.ts"), content: "x" } }] }, timestamp: "2026-12-20T10:01:00Z", cwd: root }) + "\n");
  const corruptDb = write("bulk/corrupt.db", "not a sqlite database");
  const missing = path.join(root, "removed.jsonl");
  const sessions = () => [
    { id: "good", file: goodFile, modified: Date.now(), agent: "claude-code" as const },
    { id: "removed", file: missing, modified: Date.now() - 1, agent: "claude-code" as const },
    { id: "corrupt", file: corruptDb, modified: Date.now() - 2, agent: "opencode" as const },
  ];

  test("listSessions skips the unreadable ones, keeps each remaining row's position in the folder, and says how many were skipped", async () => {
    const list = await listSessions([root], { sessions: sessions(), limit: 10 });
    expect(list.rows.length).toBe(1);
    expect(list.rows[0]!.index).toBe(1);
    expect(list.rows[0]!.id).toBe("good");
    expect(list.total).toBe(1);
    expect(list.unreadable).toBe(2);
    const text = sessionsText(list);
    expect(text).toContain("Sessions in bulk: 1, newest first.");
    expect(text).toContain("2 sessions could not be read and were skipped.");
    expect(text).not.toContain("older not shown");
    // A limit still counts the readable sessions it did not show.
    const limited = await listSessions([root], { sessions: [{ id: "good", file: goodFile, modified: Date.now(), agent: "claude-code" }, { id: "removed", file: missing, modified: 0, agent: "claude-code" }, { id: "old", file: missing, modified: 0, agent: "claude-code" }], limit: 2 });
    // limit 2 picks good + removed: one unreadable, one older not picked.
    expect(limited.rows.length).toBe(1);
    expect(limited.total).toBe(2);
    expect(limited.unreadable).toBe(1);
    expect(sessionsText(limited)).toContain("1 session could not be read and was skipped.");
  });

  test("listSessions with nothing readable still says they were skipped, not that none exist", async () => {
    const list = await listSessions([root], { sessions: [{ id: "removed", file: missing, modified: 0, agent: "claude-code" }] });
    expect(list.rows.length).toBe(0);
    expect(list.total).toBe(0);
    expect(list.unreadable).toBe(1);
    expect(sessionsText(list)).toBe("1 session found for bulk could not be read and was skipped.");
  });

  test("searchSessions reads the others, counts only what it read, and reports the skipped ones", async () => {
    const result = await searchSessions({ query: "needle", folder: root, sessions: sessions() });
    expect(result.sessions).toBe(1);
    expect(result.unreadable).toBe(2);
    expect(result.matched).toBe(1);
    expect(result.total).toBeGreaterThan(0);
    expect(result.hits.every((h) => h.session === "good")).toBe(true);
    expect(searchText(result)).toContain("Skipped 2 transcripts that could not be read.");
    const md = searchMarkdown(result, { version: "0.1.0", home: tmp, now: Date.UTC(2026, 11, 26) });
    expect(md).toContain("1 session searched");
    expect(md).toContain("skipped 2 transcripts that could not be read");
    expect(searchHtml(result, { version: "0.1.0", home: tmp, now: Date.UTC(2026, 11, 26) })).toContain("skipped 2 transcripts that could not be read");
  });

  test("agentOfFile and finders on missing paths return without throwing", async () => {
    expect(await agentOfFile(missing, { HOME: tmp })).toBe("claude-code");
    expect(await findClaudeSessions([path.join(tmp, "no-such-folder")], { HOME: tmp, CLAUDE_CONFIG_DIR: path.join(tmp, "no-such-config") })).toEqual([]);
  });
});

describe("unicode", () => {
  test("shortText and snippetAround never cut a surrogate pair in half", () => {
    expect(shortText("😀😀😀😀", 4)).toBe("😀…");
    expect(shortText("ab😀cd", 4)).toBe("ab…");
    expect(shortText("a😀b", 10)).toBe("a😀b");
    expect(shortText("a😀b", 4)).toBe("a😀b");
    expect(shortText("a😀b", 3)).toBe("a…");
    for (let max = 1; max < 12; max++) expect(hasLoneSurrogate(shortText("a😀b😀c🎉d", max))).toBe(false);
    for (let max = 6; max < 30; max++) for (const start of [0, 1, 2, 3, 4, 5]) expect(hasLoneSurrogate(snippetAround("😀".repeat(20) + "x" + "😀".repeat(start), ["x"], max))).toBe(false);
    expect(sliceText("a😀b", 0, 2)).toBe("a");
    expect(sliceText("a😀b", 1, 3)).toBe("😀");
    expect(sliceText("a😀b", 2, 4)).toBe("b");
    expect(sliceText("a😀b", 3, 6)).toBe("b");
  });

  test("unicode prompts, commands and paths count like ASCII ones", () => {
    const cwd = path.join(tmp, "unicode");
    const emojiPath = path.join(cwd, "😀", "ünï 文件.ts");
    const text =
      JSON.stringify({ type: "user", message: { content: "Fix the 🐛 in 文件.ts — مرحبا e\u0301" }, timestamp: "2026-12-20T10:00:00Z", cwd }) + "\n" +
      JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "u1", name: "Edit", input: { file_path: emojiPath, old_string: "é", new_string: "e\u0301" } }, { type: "tool_use", id: "u2", name: "Bash", input: { command: "echo 'こんにちは 🌍' && npm test" } }] }, timestamp: "2026-12-20T10:01:00Z", cwd }) + "\n" +
      JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "u1", content: "ok" }, { type: "tool_result", tool_use_id: "u2", content: "こんにちは 🌍\nTests: 2 passed", is_error: false }] }, timestamp: "2026-12-20T10:02:00Z", cwd }) + "\n";
    const session = parseClaudeTranscript(text, cwd);
    expect(session.toolCalls).toBe(2);
    expect(session.prompts).toBe(1);
    expect(session.touches.length).toBe(2);
    const recap = buildRecap(session, [cwd]);
    expect(recap.edited.map((f) => f.path)).toEqual(["😀/ünï 文件.ts"]);
    expect(recap.commands).toBe(1);
    expect(recap.checks.map((c) => `${c.kind}:${c.outcome}`)).toEqual(["test:pass"]);
    // A lone surrogate written as a JSON escape (what an encoder emits) is read, not thrown on.
    const lone = parseClaudeTranscript(JSON.stringify({ type: "user", message: { content: "x\ud800y" }, timestamp: "2026-12-20T10:00:00Z", cwd }) + "\n", cwd);
    expect(lone.prompts).toBe(1);
    expect(hasLoneSurrogate(shortText("a" + "😀".repeat(20), 10))).toBe(false);
  });
});
