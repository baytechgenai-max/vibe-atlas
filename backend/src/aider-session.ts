/**
 * Aider sessions (`aider-chat`, the terminal pair programmer) for `recap` and `sessions`: what an
 * Aider session touched, read from the chat history file Aider keeps in the repository.
 *
 * The reading follows the one in Baton (the sibling product, `code/src/aider-session.ts`, written
 * the same day from the same source) and is adapted to this session model. The format is Aider's
 * own, read in its public source, github.com/Aider-AI/aider, tag `v0.86.2` (the newest release tag);
 * Aider was not installed or run, and no real history was captured:
 *
 * - `aider/args.py`: `--chat-history-file` (`AIDER_CHAT_HISTORY_FILE`, `chat-history-file:` in
 *   `.aider.conf.yml`) defaults to `<git root>/.aider.chat.history.md` (`.aider.chat.history.md` in
 *   the current folder when there is no repository). `--input-history-file` is `.aider.input.history`
 *   (what was typed, no times: not read).
 * - `aider/io.py`: every start appends `"\n# aider chat started at YYYY-MM-DD HH:MM:SS\n\n"` (local
 *   time, no zone): each such section is one session here. `user_input` writes the person's message,
 *   one `#### ` line per line of it (`#### <blank>` for an empty one); `ai_output` the model's reply as
 *   it is; `tool_output`, `tool_warning`, `tool_error` and the question and answer of `confirm_ask`
 *   (`<question> <answer>`, one letter) are `> ` lines. Every line Aider writes itself ends in two
 *   spaces (`append_chat_history`: a Markdown line break), so a `#### ` or `> ` line without them is a
 *   heading or a quote inside a reply. The file is opened in text mode: CRLF on Windows.
 * - `aider/coders/base_coder.py` (all `tool_output`): `Applied edit to <path>` (once per file, after
 *   `update_files`), `Create new file?` with the path as its subject on the line before it, `Added
 *   <path> to the chat.`, `Running <command>` for a shell command the model suggested and the person
 *   allowed, `Added N lines of output to the chat.`, `Attempt to fix lint errors?` and `Attempt to fix
 *   test errors?` (`--auto-lint`, on by default; `--auto-test` with `--test-cmd`). `aider/repo.py`:
 *   `Commit <short hash> <message>`. `aider/commands.py`: `/undo` writes `Removed: <hash> <message>`;
 *   `/test` is `/run` that adds the output to the chat only on a non-zero exit (`Added N lines of output
 *   to the chat.`), and with no argument and no `--test-cmd` it runs nothing; `/run` and `!` ask whether
 *   to add the output (which says nothing about how the command ended); `/lint` asks `Fix lint errors
 *   in <file>?` when the linter found errors; `/git <args>` runs git.
 * - `aider/run_cmd.py`: a command's output goes to the terminal with `print`, never to the history file,
 *   and its exit status is not written anywhere: **Aider records no exit code.** A command is
 *   "outcome not recorded by Aider" except a `/test <command>` or an auto-test (a failure shows, so
 *   anything else was a pass), `--auto-lint` and `/lint` (the question to fix shows a failure).
 *
 * The edit blocks of a reply (SEARCH/REPLACE, unified diff, `*** Begin Patch`) give the lines each
 * `Applied edit to` changed, and the lines they added and removed for the test-weakening check; the
 * whole-file format has none (a file is rewritten whole), so it counts +0 −0 here, until git says
 * otherwise (see {@link aiderGitDetails}: the commits Aider names, read with `git show --numstat`,
 * give exact counts and real times for what they took in).
 *
 * Aider times nothing but the start of a session. So touches are ordered by their place in the
 * history (as Cursor's are, one millisecond apart from the header's time) and `end` is the file's
 * last write, for the last session only; the other sessions have none. Replies, tool output and file
 * contents are never kept; only structure: paths, line counts, command lines, the check outcomes.
 *
 * Not read: `.aider.llm.history`, `.aider.input.history`, a history file named in a `.env`, the home
 * folder's `.aider.conf.yml` or `--config` (only `AIDER_CHAT_HISTORY_FILE` and the repository's
 * `.aider.conf.yml` `chat-history-file:` are followed). Two Aiders writing one file at once would
 * interleave their sessions; that is not told apart.
 *
 * Parsing is a line state machine ({@link AiderSection}); the disk is touched only by
 * {@link readAiderHistory}, {@link findAiderSessions}, {@link isAiderHistory} and {@link loadAiderSession}.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { patchOpsIn } from "./codex-session.ts";
import { addSignals, testSignals, type TestSignals } from "./session-checks.ts";
import { forEachLine, parseNumstat, stripBom, textDiffCounts, type GitRunner, type ParsedSession, type SessionFile, type Touch, type TranscriptMeta } from "./session-recap.ts";

/** The default name of the chat history file (`--chat-history-file`). */
export const AIDER_HISTORY = ".aider.chat.history.md";

/**
 * A file Aider keeps for itself at the top of the repository (`.aider.chat.history.md`,
 * `.aider.input.history`, `.aider.llm.history`, `.aider.tags.cache.v4/`, `.aider.conf.yml` is the
 * person's own and is not matched): written by Aider's running, not changed by the session's work.
 */
export const isAiderOwnFile = (rel: string): boolean => /^\.aider\.(?:chat\.history\.md|input\.history|llm\.history|tags\.cache\.v\d+(?:\/|$))/.test(rel);

/** Why an Aider session has no replay: its history times nothing but the start of a session. */
export const AIDER_UNTIMED = "Aider's history times only the start of a session, so its edits have no times to replay (git's commit times give them when the commits are in this repository).";
/** Why a command's outcome is unknown: the history file holds no exit status. */
export const AIDER_NO_EXIT = "Aider does not record a command's exit code";
/** Why a bare `/test` is unknown: it runs `--test-cmd`, which the history does not name, or nothing. */
export const AIDER_TEST_UNKNOWN = "Aider does not say which command a bare /test ran, or whether it ran one (with no --test-cmd it runs nothing), and it records no exit code";
/** Why a `/lint` with no error is unknown: Aider writes nothing when the linter finds none. */
export const AIDER_LINT_UNKNOWN = "Aider writes nothing when a linter finds no errors (or has nothing to lint), and records no exit code";

const HEADER = /^# aider chat started at (\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})\s*$/;

const str = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value : undefined);

/** A session's id: its header's time as `MMDD-HHMMSS` (what `--session` takes; `sessions` shows its first 8 characters). */
function idOf(m: RegExpExecArray): string {
  return `${m[2]}${m[3]}-${m[4]}${m[5]}${m[6]}`;
}

/** A `####` line Aider wrote for the person's message: its text, or undefined. */
function userLine(line: string): string | undefined {
  if (!line.endsWith("  ")) return undefined;
  const body = line.slice(0, -2);
  if (body === "####") return "";
  return body.startsWith("#### ") ? body.slice(5).trimEnd() : undefined;
}

/** A `> ` line Aider wrote for a tool message or an answer: its text, or undefined. */
function toolLine(line: string): string | undefined {
  if (!line.startsWith(">") || !line.endsWith("  ")) return undefined;
  const body = line.slice(1, -2);
  return (body.startsWith(" ") ? body.slice(1) : body).trimEnd();
}

/** A line the person typed that does something: a request, or a command that works on the code (not `/exit`, `/add`, `/ls`, ...). */
const works = (t: string): boolean => t !== "" && t !== "<blank>" && (!/^\//.test(t) || /^\/(ask|code|architect|context|run|test|lint|git|commit|undo)\b/.test(t));

/** The `/command` words whose rest is the person's request to the model. */
const ASKING = new Set(["ask", "code", "architect", "context"]);

/** The answer in a logged question: `Create new file? (Y)es/(N)o [Yes]: y` -> `y`. */
function answered(line: string): string {
  return /: ?(\S+)$/.exec(line)?.[1]?.toLowerCase() ?? "";
}

// ---------------------------------------------------------------------------------------------
// The edit blocks of a reply

/** What the edit blocks of one reply did to a file: line counts and test signals. */
interface BlockEdit {
  added: number;
  removed: number;
  signals?: TestSignals;
}

function merge(into: Map<string, BlockEdit>, file: string, edit: BlockEdit): void {
  const seen = into.get(file);
  if (!seen) {
    into.set(file, { ...edit });
    return;
  }
  seen.added += edit.added;
  seen.removed += edit.removed;
  if (edit.signals) seen.signals = addSignals(seen.signals, edit.signals);
}

function withSignals(edit: BlockEdit, added: readonly string[], removed: readonly string[]): BlockEdit {
  const signals = testSignals(added, removed);
  if (signals.skipsAdded || signals.skipsRemoved || signals.onlyAdded || signals.assertsAdded || signals.assertsRemoved) edit.signals = signals;
  return edit;
}

const SEARCH_HEAD = /^<{5,9} SEARCH>?\s*$/;
const DIVIDER = /^={5,9}\s*$/;
const REPLACE_END = /^>{5,9} REPLACE\s*$/;

/** The file name on a line before a SEARCH marker (the fence's own line, a `*` or quotes around it, a closing colon, removed). */
function fileName(line: string): string | undefined {
  const name = line.trim().replace(/^[#*`'"\s]+|[*`'":\s]+$/g, "");
  return name !== "" && !/^(?:```|<{5,9}|={5,9}|>{5,9})/.test(name) ? name : undefined;
}

/** Aider's own `<<<<<<< SEARCH` / `=======` / `>>>>>>> REPLACE` blocks in a reply, per file. */
function searchReplaceBlocks(lines: readonly string[], into: Map<string, BlockEdit>): void {
  let last: string | undefined;
  for (let i = 0; i < lines.length; i++) {
    if (!SEARCH_HEAD.test(lines[i]!)) continue;
    // The file name is on the line before the fence (`diff`), or just before the marker (`diff-fenced`).
    let name: string | undefined;
    for (let back = i - 1; back >= Math.max(0, i - 3); back--) {
      const line = lines[back]!.trim();
      if (line === "" || line.startsWith("```")) continue;
      name = fileName(line);
      break;
    }
    name ??= last;
    const search: string[] = [];
    const replace: string[] = [];
    let at = i + 1;
    while (at < lines.length && !DIVIDER.test(lines[at]!)) search.push(lines[at++]!);
    at++;
    while (at < lines.length && !REPLACE_END.test(lines[at]!)) replace.push(lines[at++]!);
    if (at >= lines.length || !name) {
      i = at;
      continue;
    }
    last = name;
    const counts = textDiffCounts(search.join("\n"), replace.join("\n"));
    merge(into, name, withSignals({ added: counts.added, removed: counts.removed }, replace, search));
    i = at;
  }
}

/** A unified diff (`udiff` format) in a reply: the `+++` file, its hunks' `+` and `-` lines. */
function unifiedDiffBlocks(lines: readonly string[], into: Map<string, BlockEdit>): void {
  let file: string | undefined;
  let inHunk = false;
  let added: string[] = [];
  let removed: string[] = [];
  const flush = (): void => {
    if (file && (added.length > 0 || removed.length > 0)) merge(into, file, withSignals({ added: added.length, removed: removed.length }, added, removed));
    added = [];
    removed = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.startsWith("--- ") && (lines[i + 1] ?? "").startsWith("+++ ")) {
      flush();
      const target = (lines[i + 1] ?? "").slice(4).split("\t")[0]!.trim();
      file = target === "/dev/null" ? line.slice(4).split("\t")[0]!.trim() : target.replace(/^b\//, "");
      inHunk = false;
      i++;
    } else if (line.startsWith("@@")) inHunk = true;
    else if (line.startsWith("```")) {
      flush();
      inHunk = false;
    } else if (inHunk && file) {
      if (line.startsWith("+")) added.push(line.slice(1));
      else if (line.startsWith("-")) removed.push(line.slice(1));
    }
  }
  flush();
}

/** What the edit blocks in a reply did, per file (empty for a reply with none, or the whole-file format). */
export function editsInReply(text: string): Map<string, BlockEdit> {
  const out = new Map<string, BlockEdit>();
  if (!/(?:<{5,9} SEARCH|^--- |\*\*\* Begin Patch)/m.test(text)) return out;
  const lines = text.split("\n");
  searchReplaceBlocks(lines, out);
  if (out.size === 0) unifiedDiffBlocks(lines, out);
  if (out.size === 0) {
    for (const op of patchOpsIn(text)) merge(out, op.moveTo ?? op.path, { added: op.added, removed: op.removed, ...(op.signals ? { signals: op.signals } : {}) });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// One session

/** What a failing check says, as `Touch.exitWhy`. */
const FAIL_TEST = "Aider added the /test's output to the chat, which it does only on a non-zero exit (the code is not recorded)";
const PASS_TEST = "Aider adds a /test's output to the chat only on a non-zero exit, and it did not";
const FAIL_LINT = "Aider asked whether to fix the linter's errors (the code is not recorded)";
const FAIL_AUTO_TEST = "Aider asked whether to fix the test failures (--auto-test; the code is not recorded)";
const PASS_AFTER_FIX = "Aider applied a fix and did not ask again, which it does when the check still fails";

/** The history file's local-time header, as Unix ms. */
function headerTime(m: RegExpExecArray): number {
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number) as [number, number, number, number, number, number];
  // Aider writes its own clock, local time with no zone: read as this machine's local time.
  return new Date(y, mo - 1, d, h, mi, s).getTime();
}

/** One `# aider chat started at` section of a history, read a line at a time. */
export class AiderSection {
  readonly session: ParsedSession;
  /** The section's person-typed work: false for one that was started and closed again (only `/exit`, `/add`, `/ls`). */
  hasInput = false;
  /** The first request typed (not a command), for a title when asked. */
  prompt?: string;

  private tick = 0;
  private readonly created = new Set<string>();
  private readonly pending = new Map<string, BlockEdit>();
  private since: number[] = [];
  private readonly commits: { hash: string; message: string; touches: number[] }[] = [];
  private readonly undone = new Set<Touch>();
  private seg: string[] = [];
  private user: string[] = [];
  private previous = "";
  private testRun: Touch | undefined;
  private lintRun: Touch | undefined;
  private fixing: { test?: boolean; lint?: boolean } = {};
  private tentative: Touch[] = [];

  constructor(
    readonly id: string,
    private readonly startMs: number | undefined,
    private readonly cwd: string,
  ) {
    this.session = { id, agent: "aider", cwd, toolCalls: 0, subagents: 0, touches: [], untimed: AIDER_UNTIMED };
    if (startMs !== undefined) {
      this.session.start = startMs;
      // Aider ran from its start; the person's first message is not timed.
      this.session.firstPrompt = startMs;
    }
  }

  /** The next position in the history as a time: the header's, one millisecond further for each touch. */
  private order(): number | undefined {
    return this.startMs === undefined ? undefined : this.startMs + this.tick++;
  }

  private push(touch: Omit<Touch, "at">): Touch {
    const at = this.order();
    const t: Touch = { ...touch, ...(at !== undefined ? { at } : {}) };
    this.session.touches.push(t);
    return t;
  }

  private abs(file: string): string {
    return path.resolve(this.cwd, file);
  }

  private command(tool: string, command: string, extra: Partial<Touch> = {}): Touch {
    this.session.toolCalls++;
    return this.push({ tool, kind: "run", paths: [], command, ...extra });
  }

  /** One line of the section, without its line end. */
  line(raw: string): void {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    const u = userLine(line);
    if (u !== undefined) {
      this.user.push(u);
      return;
    }
    this.flushUser();
    const t = toolLine(line);
    if (t !== undefined) {
      this.flushSegment();
      this.tool(t);
    } else this.seg.push(line);
  }

  /** The end of the section: nothing more is coming. */
  finish(): void {
    this.flushUser();
    this.flushSegment();
    // A commit `/undo` took back: its edits are not in the code any more.
    const gone = [...this.undone];
    if (gone.length > 0) {
      const keep = this.session.touches.filter((t) => !this.undone.has(t));
      const index = new Map(keep.map((t, i) => [t, i]));
      for (const c of this.commits) c.touches = c.touches.map((i) => index.get(this.session.touches[i]!)).filter((i): i is number => i !== undefined);
      this.session.touches = keep;
    }
    if (this.commits.length > 0) this.session.namedCommits = this.commits;
  }

  private flushSegment(): void {
    const text = this.seg.join("\n");
    this.seg = [];
    if (text.trim() === "") return;
    // The newest reply with edit blocks is the one whose edits are applied next.
    const blocks = editsInReply(text);
    if (blocks.size > 0) {
      this.pending.clear();
      for (const [file, edit] of blocks) this.pending.set(file, edit);
    }
  }

  private flushUser(): void {
    if (this.user.length === 0) return;
    const block = this.user;
    this.user = [];
    this.flushSegment();
    this.typed(block.join("\n"));
  }

  private typed(raw: string): void {
    const text = raw.trim();
    // `Run shell commands? ... all` typed through a group preference is logged as the person's line too.
    if (text === "" || text === "<blank>" || /\(Y\)es\/\(N\)o/.test(text)) return;
    this.testRun = undefined;
    this.lintRun = undefined;
    this.tentative = [];
    if (works(text)) this.hasInput = true;
    const m = /^([/!])\s*(\S*)\s*([\s\S]*)$/.exec(text);
    if (!m) {
      this.prompted(text);
      return;
    }
    const [, lead, word, rest] = m as unknown as [string, string, string, string];
    const name = lead === "!" ? "run" : word.toLowerCase();
    const args = (lead === "!" ? `${word} ${rest}` : rest).trim();
    if (name === "run" || name === "shell") {
      if (args) this.command(lead === "!" ? "!" : "/run", args, { resultUnknown: AIDER_NO_EXIT });
    } else if (name === "test") {
      this.testRun = this.command("/test", args || "/test", { checkKind: "test" });
      // A command that ran and did not add its output to the chat exited 0; the line that says otherwise follows.
      if (args) Object.assign(this.testRun, { exit: 0, exitWhy: PASS_TEST });
      else this.testRun.resultUnknown = AIDER_TEST_UNKNOWN;
    } else if (name === "lint") {
      this.lintRun = this.command("/lint", "/lint", { checkKind: "lint", resultUnknown: AIDER_LINT_UNKNOWN });
    } else if (name === "git") {
      if (args) this.command("/git", `git ${args}`, { resultUnknown: AIDER_NO_EXIT });
    } else if (ASKING.has(name) && lead === "/" && args) this.prompted(args);
  }

  private prompted(text: string): void {
    this.prompt ??= text;
  }

  private tool(c: string): void {
    let m: RegExpExecArray | null;
    if ((m = /^Applied edit to (.+)$/.exec(c))) {
      this.applied(m[1]!.trim());
    } else if (/^Create new file\?/.test(c)) {
      if (["y", "a"].includes(answered(c)) && this.previous) this.created.add(this.previous);
    } else if ((m = /^Commit ([0-9a-f]{7,40})(?: (.*))?$/.exec(c))) {
      this.commits.push({ hash: m[1]!, message: (m[2] ?? "").trim(), touches: this.since });
      this.since = [];
    } else if ((m = /^Removed: ([0-9a-f]{7,40})\b/.exec(c))) {
      // `/undo` took the last Aider commit back and restored its files.
      let at = this.commits.length - 1;
      while (at >= 0 && !(this.commits[at]!.hash.startsWith(m[1]!) || m[1]!.startsWith(this.commits[at]!.hash))) at--;
      if (at >= 0) for (const i of this.commits.splice(at, 1)[0]!.touches) this.undone.add(this.session.touches[i]!);
    } else if ((m = /^Added (?!\d+ (?:lines? of output|files? from directory) )(.+) to (?:the chat|read-only files)\.?$/.exec(c))) {
      this.push({ tool: "add", kind: "read", paths: [this.abs(m[1]!.trim())] });
    } else if ((m = /^Running (.+)$/.exec(c))) {
      this.command("Running", m[1]!.trim(), { resultUnknown: AIDER_NO_EXIT });
    } else if (/^Added \d+ lines? of output to the chat\.$/.test(c)) {
      // `/test` adds its output only when the command failed.
      if (this.testRun) Object.assign(this.testRun, { failed: true, exit: undefined, exitWhy: FAIL_TEST, resultUnknown: undefined });
      this.testRun = undefined;
    } else if (/^Attempt to fix (test|lint) errors\?/.test(c)) {
      const test = /test errors/.test(c);
      // Aider asked again: the fix did not clear it, so the pass assumed for it is withdrawn.
      for (const t of this.tentative) this.session.touches.splice(this.session.touches.indexOf(t), 1);
      this.tentative = [];
      this.command(test ? "auto-test" : "auto-lint", test ? "aider --test-cmd (auto-test)" : "aider auto-lint", {
        checkKind: test ? "test" : "lint",
        failed: true,
        exitWhy: test ? FAIL_AUTO_TEST : FAIL_LINT,
      });
      this.fixing = { [test ? "test" : "lint"]: answered(c) === "y" };
    } else if (/^Fix lint errors in .+\?/.test(c)) {
      if (this.lintRun) Object.assign(this.lintRun, { failed: true, exitWhy: FAIL_LINT, resultUnknown: undefined });
      this.lintRun = undefined;
    } else if (/^No dirty files to lint\.?$/.test(c)) {
      if (this.lintRun) this.lintRun.notRun = true;
      this.lintRun = undefined;
    }
    this.previous = c;
  }

  private applied(file: string): void {
    const edit = this.pending.get(file);
    this.pending.delete(file);
    const created = this.created.has(file);
    this.session.toolCalls++;
    this.push({
      tool: "Applied edit",
      kind: "edit",
      paths: [this.abs(file)],
      added: edit?.added ?? 0,
      removed: edit?.removed ?? 0,
      ...(created ? { created: true } : {}),
      ...(edit?.signals ? { signals: edit.signals } : {}),
    });
    this.since.push(this.session.touches.length - 1);
    // A fix the person allowed was applied; if the linter or the tests fail again, Aider asks again.
    this.tentative = [];
    if (this.fixing.lint) this.tentative.push(this.command("auto-lint", "aider auto-lint", { checkKind: "lint", exit: 0, exitWhy: PASS_AFTER_FIX }));
    if (this.fixing.test) this.tentative.push(this.command("auto-test", "aider --test-cmd (auto-test)", { checkKind: "test", exit: 0, exitWhy: PASS_AFTER_FIX }));
    this.fixing = {};
  }
}

// ---------------------------------------------------------------------------------------------
// A history file

export interface AiderSessionInfo {
  id: string;
  /** Unix ms of the header (local time), when the section has one. */
  start?: number;
  hasInput: boolean;
  prompt?: string;
  session: ParsedSession;
}

/** The sections in a history file's text (tests, small files), oldest first. */
export function parseAiderHistory(text: string, cwd: string): AiderSessionInfo[] {
  const reader = sectionReader(cwd);
  for (const line of stripBom(text).split("\n")) reader.line(line);
  return reader.finish();
}

function sectionReader(cwd: string): { line(raw: string): void; finish(): AiderSessionInfo[] } {
  const done: AiderSessionInfo[] = [];
  let current: AiderSection | undefined;
  /** Text before the first header (a file cut at its start, or an older format): kept only when it holds something. */
  let stray: string[] = [];
  const close = (): void => {
    if (!current) return;
    current.finish();
    done.push({ id: current.id, ...(current.session.start !== undefined ? { start: current.session.start } : {}), hasInput: current.hasInput, ...(current.prompt ? { prompt: current.prompt } : {}), session: current.session });
    current = undefined;
  };
  return {
    line(raw) {
      const m = HEADER.exec(raw.endsWith("\r") ? raw.slice(0, -1) : raw);
      if (m) {
        close();
        stray = [];
        current = new AiderSection(idOf(m), headerTime(m), cwd);
      } else if (current) current.line(raw);
      else stray.push(raw);
    },
    finish() {
      close();
      return done;
    },
  };
}

interface Cached {
  key: string;
  sections: AiderSessionInfo[];
}
const cache = new Map<string, Cached>();

/** Every session of a history file, oldest first (read in one pass, and kept while the file does not change). */
export async function readAiderHistory(file: string, cwd: string): Promise<AiderSessionInfo[]> {
  const stat = await fs.stat(file).catch(() => null);
  if (!stat?.isFile()) return [];
  const key = `${stat.mtimeMs}:${stat.size}:${cwd}`;
  const hit = cache.get(file);
  if (hit?.key === key) return hit.sections;
  const reader = sectionReader(cwd);
  try {
    await forEachLine(file, (line) => reader.line(line));
  } catch {
    return [];
  }
  const sections = reader.finish();
  // The last section of the file is the one still being written: its end is the file's last write.
  const last = sections[sections.length - 1];
  if (last && stat.mtimeMs > (last.start ?? 0)) last.session.end = stat.mtimeMs;
  cache.delete(file);
  cache.set(file, { key, sections });
  while (cache.size > 4) cache.delete(cache.keys().next().value!);
  return sections;
}

/** `chat-history-file:` from `.aider.conf.yml` text (a plain `key: value` line; quotes and a comment removed). */
export function confHistoryFile(text: string): string | undefined {
  const m = /^chat-history-file:[ \t]*(.*)$/m.exec(text.replace(/\r\n?/g, "\n"));
  if (!m) return undefined;
  let v = m[1]!.trim();
  const quoted = /^(["'])(.*?)\1/.exec(v);
  // `\s#` (one whitespace char) then `#`: `\s+#` backtracked through a long blank run from every position.
  v = quoted ? quoted[2]! : v.replace(/\s#.*$/, "").trim();
  return str(v);
}

/** The history files Aider may have written for a repository folder: the one named in the environment or `.aider.conf.yml`, then the default. */
async function historyFiles(root: string, env: Record<string, string | undefined>): Promise<string[]> {
  const names: string[] = [];
  if (str(env.AIDER_CHAT_HISTORY_FILE)) names.push(env.AIDER_CHAT_HISTORY_FILE!);
  const conf = await fs.readFile(path.join(root, ".aider.conf.yml"), "utf8").catch(() => "");
  const named = confHistoryFile(conf);
  if (named) names.push(named);
  names.push(AIDER_HISTORY);
  return [...new Set(names.map((n) => path.resolve(root, n)))];
}

/** Whether a file is an Aider chat history: the header Aider writes at each start is at its beginning. */
export async function isAiderHistory(file: string): Promise<boolean> {
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(file, "r");
    const buf = Buffer.alloc(64 * 1024);
    const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
    return stripBom(buf.subarray(0, bytesRead).toString("utf8")).split(/\r?\n/).some((l) => HEADER.test(l));
  } catch {
    return false;
  } finally {
    await handle?.close();
  }
}

/**
 * The Aider sessions recorded for `dirs` (the folder as given and its real path), newest first:
 * every session of the repository's history file that has input, so Aider started and closed again
 * is not one. A history in `$AIDER_CHAT_HISTORY_FILE` or named by the folder's `.aider.conf.yml` counts too.
 */
export async function findAiderSessions(dirs: readonly string[], env: Record<string, string | undefined> = process.env): Promise<SessionFile[]> {
  const found = new Map<string, SessionFile>();
  const seen = new Set<string>();
  for (const dir of new Set(dirs.map((d) => path.resolve(d)))) {
    for (const file of await historyFiles(dir, env)) {
      const real = await fs.realpath(file).catch(() => null);
      // /var and /private/var (macOS) are one folder: one file, once.
      if (!real || seen.has(real)) continue;
      seen.add(real);
      if (!(await isAiderHistory(file))) continue;
      const sections = await readAiderHistory(file, dir);
      for (const s of sections) {
        if (!s.hasInput) continue;
        found.set(`${file}#${s.id}`, { id: s.id, file, modified: s.session.end ?? s.start ?? 0, agent: "aider", cwd: dir });
      }
    }
  }
  return [...found.values()].sort((a, b) => b.modified - a.modified);
}

/**
 * Reads one session of a history file: the one `session.id` names, else (a file given by path)
 * the newest with input, else the newest. A copy, so what the recap adds to it stays out of the cache.
 */
export async function loadAiderSession(session: SessionFile, fallbackCwd: string, meta?: TranscriptMeta): Promise<ParsedSession> {
  const sections = await readAiderHistory(session.file, session.cwd ?? fallbackCwd);
  const picked = sections.find((s) => s.id === session.id) ?? [...sections].reverse().find((s) => s.hasInput) ?? sections[sections.length - 1];
  if (!picked) return { id: session.id, agent: "aider", cwd: session.cwd ?? fallbackCwd, toolCalls: 0, subagents: 0, touches: [] };
  if (meta?.wantPrompt && picked.prompt) meta.prompt = picked.prompt;
  return structuredClone(picked.session);
}

// ---------------------------------------------------------------------------------------------
// What git adds

/**
 * The commits Aider names (`Commit <hash> <message>` after each applied edit) read in git, when the
 * repository is there: each took in the files edited since the one before it, so its `--numstat`
 * gives those edits' exact line counts, and its commit time the time they were made. The touches in
 * between (a test run, a command) get the times between their neighbours', in order. A commit this
 * repository does not have (another clone) is skipped. Returns whether any edit got a real time.
 */
export async function aiderGitDetails(session: ParsedSession, root: string, run: GitRunner): Promise<boolean> {
  const commits = session.namedCommits ?? [];
  const anchors = new Map<number, number>();
  for (const c of commits) {
    if (c.touches.length === 0) continue;
    let text: string;
    try {
      text = await run(["show", "--format=%x1e%ct", "--numstat", "--no-renames", "--relative", c.hash]);
    } catch {
      continue;
    }
    const m = /\x1e(\d+)\n/.exec(text);
    if (!m) continue;
    const when = Number(m[1]) * 1000;
    const files = new Map(parseNumstat(text.slice(text.indexOf("\n", m.index) + 1)).map((f) => [f.path, f]));
    const counted = new Set<string>();
    for (const i of c.touches) {
      const touch = session.touches[i];
      if (!touch || touch.kind !== "edit") continue;
      const rel = path.relative(root, touch.paths[0]!).split(path.sep).join("/");
      const f = files.get(rel);
      if (f && !counted.has(rel)) {
        // The commit holds the net change of everything edited since the last one: counted once.
        counted.add(rel);
        touch.added = f.added;
        touch.removed = f.removed;
      } else if (f) {
        touch.added = 0;
        touch.removed = 0;
      }
      anchors.set(i, when);
    }
  }
  if (anchors.size === 0) return false;
  // Real times at the anchors; the places between are spread in order, one millisecond apart at least.
  const times = session.touches.map((t) => t.at ?? 0);
  const idx = [...anchors.keys()].sort((a, b) => a - b);
  let prev = -1;
  for (const i of idx) {
    const to = anchors.get(i)!;
    const from = prev >= 0 ? times[prev]! : (session.start ?? to);
    for (let k = prev + 1; k < i; k++) times[k] = Math.floor(from + ((to - from) * (k - prev)) / (i - prev));
    times[i] = to;
    prev = i;
  }
  for (let k = prev + 1; k < times.length; k++) times[k] = times[prev]! + (k - prev);
  for (let k = 1; k < times.length; k++) times[k] = Math.max(times[k]!, times[k - 1]! + 1);
  session.touches.forEach((t, k) => {
    t.at = times[k]!;
  });
  if (session.end !== undefined) session.end = Math.max(session.end, times[times.length - 1]!);
  delete session.untimed;
  return true;
}
