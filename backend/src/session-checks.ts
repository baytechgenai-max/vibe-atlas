/**
 * The facts a reviewer checks before trusting an agent's session, read from its transcript:
 * which shell commands were checks (tests, builds, type checks, linters) and how they ended,
 * which edited files are tests and what an edit did to them (skips added, assertions removed),
 * and which part of a shell command actually runs (a heredoc that only writes a file does not).
 *
 * Pure functions over strings; nothing here reads a file or keeps a file's content. The review
 * built from these facts is in `session-review.ts`.
 */

/** A shell command that checks the work. */
export type CheckKind = "test" | "build" | "typecheck" | "lint";

/** How a check ended, as far as the transcript can tell. */
export type Outcome = "pass" | "fail" | "unknown";

// ---------------------------------------------------------------------------------------------
// What part of a command runs

/** Words that run the text a heredoc feeds them as shell commands. */
const SHELL_READERS = /^(?:(?:ba|z|da|k|fi)?sh|ssh|eval|source|\.)$/;

/** The first word of the last command on `text` (after `|`, `;`, `&&`, `||`), env assignments and `sudo`/`env` skipped. */
function receiver(text: string): string {
  const segment = text.split(/\|\|?|&&|;/).pop() ?? "";
  const words = segment.trim().split(/\s+/).filter(Boolean);
  let i = 0;
  while (i < words.length && (/^\w+=/.test(words[i]!) || words[i] === "sudo" || words[i] === "env" || words[i] === "command" || words[i] === "exec")) i++;
  return (words[i] ?? "").replace(/^.*\//, "");
}

/**
 * The text of a shell command that the shell runs: heredoc bodies are taken out unless they go to
 * a shell (`bash <<EOF`), and so are the script strings of `python -c`, `node -e`, `ruby -e`,
 * `perl -e`, `deno eval`. A command that writes a test file holding `git push --force` (a
 * heredoc into `cat > x.test.ts`) does not push; flagging it as a force push is a false alarm
 * that teaches people to ignore the flags.
 */
export function executedText(command: string): string {
  let out = command;
  // Heredocs: `<<EOF`, `<<-EOF`, `<<'EOF'`, `<<"EOF"`; the body runs to a line holding only the word.
  const heredoc = /<<(-?)\s*(['"]?)([A-Za-z_][\w.-]*)\2/g;
  let result = "";
  let from = 0;
  for (let m = heredoc.exec(out); m; m = heredoc.exec(out)) {
    const lineEnd = out.indexOf("\n", m.index);
    if (lineEnd < 0) break;
    const word = m[3]!;
    const tabs = m[1] === "-";
    // The body ends at the first line that is the word alone (leading tabs allowed with `<<-`).
    let end = -1;
    let at = lineEnd + 1;
    while (at <= out.length) {
      const next = out.indexOf("\n", at);
      const line = out.slice(at, next < 0 ? out.length : next);
      if ((tabs ? line.replace(/^\t+/, "") : line) === word) {
        end = at;
        break;
      }
      if (next < 0) break;
      at = next + 1;
    }
    const lineStart = out.lastIndexOf("\n", m.index) + 1;
    const runs = SHELL_READERS.test(receiver(out.slice(lineStart, m.index)));
    if (runs) continue;
    result += out.slice(from, lineEnd + 1);
    from = end < 0 ? out.length : end;
    heredoc.lastIndex = from;
  }
  out = result + out.slice(from);
  // Interpreter one-liners: the quoted script is code in another language, not shell.
  out = out.replace(
    /\b((?:python\d*(?:\.\d+)?|node|nodejs|ruby|perl|bun|deno|php)\s+(?:-\w+\s+)*?(?:-c|-e|--eval|-r|eval)\s+)('[^']*'|"(?:[^"\\]|\\[\s\S])*")/g,
    "$1''",
  );
  return out;
}

// ---------------------------------------------------------------------------------------------
// Checks: tests, builds, type checks, linters

/** One command of a command line, and the operator that follows it (`""` at the end). */
export interface Segment {
  text: string;
  op: "&&" | "||" | ";" | "|" | "&" | "\n" | "";
}

/**
 * Splits a command line into its commands at `&&`, `||`, `;`, `|`, `&` and newlines outside
 * quotes. Redirections (`2>&1`, `&>log`, `>&2`) are not operators.
 */
export function segments(command: string): Segment[] {
  const out: Segment[] = [];
  let current = "";
  let quote: string | undefined;
  for (let i = 0; i < command.length; i++) {
    const c = command[i]!;
    if (quote) {
      current += c;
      if (c === "\\" && quote === '"' && i + 1 < command.length) current += command[++i];
      else if (c === quote) quote = undefined;
      continue;
    }
    if (c === "\\" && i + 1 < command.length) {
      // A backslash-newline continues the line.
      if (command[i + 1] === "\n") i++;
      else current += c + command[++i];
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      current += c;
      continue;
    }
    const two = command.slice(i, i + 2);
    let op: Segment["op"] | undefined;
    if (two === "&&" || two === "||") op = two;
    else if (two === "|&") op = "|";
    else if (c === "|") op = "|";
    else if (c === ";") op = ";";
    else if (c === "\n") op = "\n";
    else if (c === "&" && command[i - 1] !== ">" && command[i + 1] !== ">") op = "&";
    if (!op) {
      current += c;
      continue;
    }
    if (current.trim()) out.push({ text: current.trim(), op });
    else if (out.length > 0 && op !== "\n") out[out.length - 1]!.op = op;
    current = "";
    if (two === "&&" || two === "||" || two === "|&") i++;
  }
  if (current.trim()) out.push({ text: current.trim(), op: "" });
  else if (out.length > 0 && out[out.length - 1]!.op === "\n") out[out.length - 1]!.op = "";
  return out;
}

/** What may come before the program a command runs: env assignments and wrappers. */
const WRAPPERS = /^(?:(?:[A-Za-z_]\w*=(?:'[^']*'|"[^"]*"|\S*)|sudo|env|time|command|exec|nohup|nice(?:\s+-n\s*-?\d+)?|timeout\s+(?:-\S+\s+)*\S+|npx(?:\s+(?:-y|--yes))?|bunx|pnpm\s+exec|yarn\s+exec|uv\s+run|poetry\s+run|pipenv\s+run|dotenv\s+--)\s+)*/;

const CHECKS: [CheckKind, RegExp][] = [
  [
    "test",
    /^(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test(?::[\w:-]+)?\b|bun\s+test\b|(?:jest|vitest|mocha|ava|tap|karma)\b|playwright\s+test\b|cypress\s+run\b|pytest\b|python\d*(?:\.\d+)?\s+-m\s+(?:pytest|unittest)\b|go\s+test\b|cargo\s+(?:test|nextest)\b|dotnet\s+test\b|(?:\.\/)?(?:mvnw?|gradlew?)\b[^\n]*\btest\b|(?:bundle\s+exec\s+)?rspec\b|(?:vendor\/bin\/)?phpunit\b|deno\s+test\b|swift\s+test\b|ctest\b|tox\b|node\s+--test\b|make\s+(?:test|check)\b|mix\s+test\b|flutter\s+test\b)/,
  ],
  ["typecheck", /^(?:tsc\b|vue-tsc\b|(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:typecheck|type-check|check-types|tsc)\b|mypy\b|pyright\b|cargo\s+check\b)/],
  ["lint", /^(?:eslint\b|biome\s+(?:check|lint)\b|ruff\b|flake8\b|pylint\b|golangci-lint\b|cargo\s+clippy\b|rubocop\b|(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?lint\b|shellcheck\b)/],
  ["build", /^(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?build(?::[\w:-]+)?\b|cargo\s+build\b|go\s+build\b|mvn\s+(?:package|install|compile)\b|(?:\.\/)?gradlew?\s+build\b|dotnet\s+build\b|make\b(?!\s+(?:test|check|clean)\b)|vite\s+build\b|next\s+build\b)/],
];

/** The check a single command runs, if it is one. */
function checkOf(text: string): CheckKind | undefined {
  const program = text.replace(WRAPPERS, "");
  for (const [kind, pattern] of CHECKS) if (pattern.test(program)) return kind;
  return undefined;
}

/**
 * The checks a command line runs, each with whether the line's exit code says how it ended: only
 * `&&` may follow it. After a pipe (`npm test | tail`), a `;`, an `||`, a newline or a background
 * `&`, the exit code is another command's (a pipe is fine after `set -o pipefail`).
 */
export function checksIn(command: string): { kind: CheckKind; exitIsCheck: boolean }[] {
  const list = segments(executedText(command));
  const found: { kind: CheckKind; exitIsCheck: boolean }[] = [];
  let pipefail = false;
  for (let i = 0; i < list.length; i++) {
    if (/^set\s+(?:-\w*\s+)*-?\w*o\s+pipefail\b|^set\s+-o\s+pipefail\b/.test(list[i]!.text)) pipefail = true;
    const kind = checkOf(list[i]!.text);
    if (!kind) continue;
    let exitIsCheck = true;
    for (let j = i; j < list.length; j++) {
      const op = list[j]!.op;
      if (op === "" || op === "&&") continue;
      if (op === "|" && pipefail) continue;
      exitIsCheck = false;
      break;
    }
    found.push({ kind, exitIsCheck });
  }
  return found;
}

/**
 * Pass or fail from a test runner's closing summary, when the output carries one (bun, Jest,
 * Vitest, pytest, Go, cargo, Mocha, node --test, RSpec). Only the last 4,000 characters are read:
 * the summary closes the output.
 */
export function testSummary(output: string): Outcome | undefined {
  const tail = output.slice(-4_000);
  const fails = [
    /^\s*(\d+) fail\b/m, // bun
    /\bTests?:\s+(\d+) failed\b/, // jest
    /\bTests?\s+(\d+) failed\b/, // vitest
    /=+[^=\n]*\b(\d+) failed\b/, // pytest
    /\b(\d+) failing\b/, // mocha
    /^# fail (\d+)\b/m, // node --test, tap
    /\b\d+ examples?, (\d+) failures?\b/, // rspec
  ];
  for (const pattern of fails) {
    const m = pattern.exec(tail);
    if (m && Number(m[1]) > 0) return "fail";
  }
  if (/^(?:--- )?FAIL\b/m.test(tail) || /\btest result: FAILED\b/.test(tail) || /\berror\[E\d+\]|could not compile\b/.test(tail)) return "fail";
  const passes = [
    /^\s*\d+ pass\b[\s\S]*^\s*0 fail\b/m,
    /\bTests?:\s+\d+ passed, \d+ total\b/,
    /\bTests?\s+\d+ passed\b/,
    /=+[^=\n]*\b\d+ passed\b[^=\n]*=+/,
    /\b\d+ passing\b/,
    /^# fail 0\b/m,
    /\b\d+ examples?, 0 failures\b/,
    /\btest result: ok\b/,
    /^ok\s+\S+/m,
  ];
  return passes.some((p) => p.test(tail)) ? "pass" : undefined;
}

/** The exit code a tool result states (Claude Code: "Exit code 1", "Error: Exit code 1" in `toolUseResult`; Codex: "Process exited with code 1", "Exit code: 1"). */
export function exitCodeIn(output: string): number | undefined {
  const m = /(?:^|\n)\s*(?:Error:\s*)?(?:Exit code:?|Process exited with code)\s+(\d+)\b/.exec(output.slice(0, 400));
  return m ? Number(m[1]) : undefined;
}

// ---------------------------------------------------------------------------------------------
// Test files and what an edit did to them

/** Whether a path (forward slashes) is a test file. */
export function isTestPath(rel: string): boolean {
  const p = rel.replace(/\\/g, "/");
  const base = p.split("/").pop()!;
  if (/(^|\/)(tests?|__tests__|specs?|e2e|testing)\//i.test(p) && /\.\w+$/.test(base) && !/\.(md|txt|json|ya?ml|snap|lock)$/i.test(base)) return true;
  return (
    /\.(test|spec|e2e)\.[cm]?[jt]sx?$/i.test(base) ||
    /^test_.+\.py$|_test\.py$/.test(base) ||
    /_test\.go$/.test(base) ||
    /_spec\.rb$|_test\.rb$/.test(base) ||
    /(Test|Tests|Spec|IT)\.(java|kt|scala|cs|swift|php)$/.test(base) ||
    /_test\.(rs|exs|dart)$/.test(base)
  );
}

const CODE_EXT = /\.(?:[cm]?[jt]sx?|py|go|rs|java|kt|kts|scala|rb|php|cs|fs|swift|m|mm|c|cc|cpp|cxx|h|hh|hpp|vue|svelte|astro|ex|exs|erl|clj|dart|lua|sh|bash|zsh|ps1|r|jl|zig|nim|sol|sql|hs|ml)$/i;

/** Whether a path is source code (and not a test): what a test run should cover. */
export function isCodePath(rel: string): boolean {
  return CODE_EXT.test(rel) && !isTestPath(rel);
}

/** What one edit did to a test file: markers that skip or narrow tests, and assertions. */
export interface TestSignals {
  skipsAdded: number;
  skipsRemoved: number;
  onlyAdded: number;
  assertsAdded: number;
  assertsRemoved: number;
}

/** A test turned off: `.skip(`, `xit(`, `@pytest.mark.skip`, `t.Skip(`, `#[ignore]`, `@Disabled`, ... */
const SKIP = /\b(?:it|test|describe|context|suite|bench)\.(?:skip|skipIf|todo|fixme)\b|\b(?:xit|xtest|xdescribe|xcontext|xspecify)\s*\(|@pytest\.mark\.(?:skip|skipif|xfail)\b|\bpytest\.skip\s*\(|@unittest\.(?:skip|skipIf|skipUnless|expectedFailure)\b|\bself\.skipTest\s*\(|\bt\.Skip(?:Now|f)?\s*\(|#\[ignore\]|@(?:Disabled|Ignore)\b|\bpending\s*\(|\bmarkTestSkipped\s*\(/g;
/** Only some tests run: `.only(`, `fit(`, `fdescribe(`. */
const ONLY = /\b(?:it|test|describe|context|suite)\.only\b|\b(?:fit|fdescribe|fcontext)\s*\(/g;
/** An assertion in the common frameworks. */
const ASSERT = /\bexpect\s*\(|\bassert(?:[A-Z_]\w*)?\b|\.should\b|\bXCTAssert\w*|\b[tb]\.(?:Error|Errorf|Fatal|Fatalf|Fail|FailNow)\s*\(|\b(?:require|assert)\.\w+\s*\(/g;

const count = (re: RegExp, text: string) => (text.match(re) ?? []).length;

/**
 * Counts skip markers, focus markers and assertions on the lines an edit added and removed. The
 * lines are read here and dropped: only the counts are kept.
 */
export function testSignals(added: readonly string[], removed: readonly string[]): TestSignals {
  const a = added.join("\n");
  const r = removed.join("\n");
  return {
    skipsAdded: count(SKIP, a),
    skipsRemoved: count(SKIP, r),
    onlyAdded: Math.max(0, count(ONLY, a) - count(ONLY, r)),
    assertsAdded: count(ASSERT, a),
    assertsRemoved: count(ASSERT, r),
  };
}

/** The `+` and `-` lines of a `structuredPatch` (prefix dropped). */
export function patchLines(patch: unknown): { added: string[]; removed: string[] } {
  const added: string[] = [];
  const removed: string[] = [];
  if (!Array.isArray(patch)) return { added, removed };
  for (const hunk of patch) {
    const lines = (hunk as { lines?: unknown })?.lines;
    if (!Array.isArray(lines)) continue;
    for (const line of lines) {
      if (typeof line !== "string") continue;
      if (line.startsWith("+")) added.push(line.slice(1));
      else if (line.startsWith("-")) removed.push(line.slice(1));
    }
  }
  return { added, removed };
}

/** Sums signals (for a file edited several times). */
export function addSignals(into: TestSignals | undefined, more: TestSignals): TestSignals {
  const base = into ?? { skipsAdded: 0, skipsRemoved: 0, onlyAdded: 0, assertsAdded: 0, assertsRemoved: 0 };
  return {
    skipsAdded: base.skipsAdded + more.skipsAdded,
    skipsRemoved: base.skipsRemoved + more.skipsRemoved,
    onlyAdded: base.onlyAdded + more.onlyAdded,
    assertsAdded: base.assertsAdded + more.assertsAdded,
    assertsRemoved: base.assertsRemoved + more.assertsRemoved,
  };
}
