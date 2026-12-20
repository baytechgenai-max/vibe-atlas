import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { parseCodexTranscript } from "../src/codex-session.ts";
import { buildRecap, parseClaudeTranscript, type ParsedSession } from "../src/session-recap.ts";
import { reviewOf } from "../src/session-review.ts";

// A failed test run must stay a failed test run. QA 2026-12-20: a Claude Code Bash result marked
// `is_error: true` whose text did not start with "Exit code N" was read as a call that never ran,
// so the checklist said "No test command ran"; with `is_error: false` the same output read as failed.
// The fixtures are synthetic, in the exact shape Claude Code and the Codex CLI write.

// Resolved: on Windows that adds the drive letter, as the parsers do for the session folder.
const ROOT = path.resolve(path.sep, "work", "app");
/**
 * `/work/app` swapped for ROOT in every string, at every depth. A plain text swap breaks on Windows:
 * a Codex call's `arguments` is JSON inside a JSON string, so `C:\work\app` needs its backslashes
 * escaped twice there; escaped once, the arguments are not JSON and the call is lost.
 */
function rooted(value: unknown): unknown {
  if (typeof value === "string") {
    if (!value.includes("/work/app")) return value;
    if (value.startsWith("{")) {
      try {
        return JSON.stringify(rooted(JSON.parse(value)));
      } catch {}
    }
    return value.replaceAll("/work/app", ROOT);
  }
  if (Array.isArray(value)) return value.map(rooted);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, rooted(v)]));
  return value;
}
const fixture = (name: string) =>
  fs
    .readFileSync(path.join(import.meta.dir, "fixtures", name), "utf8")
    .split("\n")
    .map((line) => (line.trim() ? JSON.stringify(rooted(JSON.parse(line))) : line))
    .join("\n");

/** The Claude Code fixture's lines, each passed through `change` (parsed and written back). */
function claudeLines(change: (entry: Record<string, any>) => void = () => {}): string {
  return fixture("claude-bash-failed-test.jsonl")
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const entry = JSON.parse(line);
      change(entry);
      return JSON.stringify(entry);
    })
    .join("\n");
}
const resultOf = (entry: Record<string, any>, id: string) => (entry.message?.content ?? []).find?.((b: any) => b?.type === "tool_result" && b.tool_use_id === id);
const recapOf = (session: ParsedSession) => buildRecap(session, [ROOT]);
const testsItem = (session: ParsedSession) => reviewOf(recapOf(session)).items.find((i) => i.id === "tests")!;

describe("Claude Code: a failed Bash run marked as an error", () => {
  test("the real shape: \"Exit code 1\" first, is_error, toolUseResult \"Error: Exit code 1\"", () => {
    const session = parseClaudeTranscript(claudeLines(), ROOT);
    const recap = recapOf(session);
    expect(recap.checks.map((c) => [c.kind, c.outcome, c.why, c.command])).toEqual([["test", "fail", "the test runner's summary", "npm test"]]);
    expect(recap.commands).toBe(5);
    expect(recap.failedCommands).toBe(1);
    expect(testsItem(session).detail).toBe("The last test run failed (the test runner's summary).");
  });

  test("calls that never started are not test runs: refused, interrupted, no such tool, blocked by a hook", () => {
    const runs = parseClaudeTranscript(claudeLines(), ROOT).touches.filter((t) => t.kind === "run");
    expect(runs.map((t) => [t.command, t.notRun === true, t.exit])).toEqual([
      ["npm test", false, 1],
      ["npm run build", true, undefined],
      ["npm test -- --watch", true, undefined],
      ["npx vitest run", true, undefined],
      ["pytest -q", true, undefined],
    ]);
    // With only the refused and interrupted ones left, no test ran.
    const refusedOnly = parseClaudeTranscript(claudeLines((e) => { if (resultOf(e, "toolu_02Test") || e.message?.content?.[0]?.id === "toolu_02Test") e.message.content = []; }), ROOT);
    expect(recapOf(refusedOnly).checks).toEqual([]);
    expect(testsItem(refusedOnly).detail).toBe("No test command ran in the session, and 1 code file changed.");
  });

  test("is_error with the runner's output but no \"Exit code\" line (the QA case): a failed test run", () => {
    const session = parseClaudeTranscript(
      claudeLines((e) => {
        const block = resultOf(e, "toolu_02Test");
        if (!block) return;
        block.content = block.content.replace(/^Exit code 1\n/, "");
        delete e.toolUseResult;
      }),
      ROOT,
    );
    expect(recapOf(session).checks.map((c) => [c.kind, c.outcome, c.why])).toEqual([["test", "fail", "the test runner's summary"]]);
    expect(recapOf(session).failedCommands).toBe(1);
    expect(testsItem(session).detail).toBe("The last test run failed (the test runner's summary).");
  });

  test("the same output in text parts, and with \"Error: Exit code 1\" first", () => {
    for (const shape of ["parts", "error-prefix"] as const) {
      const session = parseClaudeTranscript(
        claudeLines((e) => {
          const block = resultOf(e, "toolu_02Test");
          if (!block) return;
          block.content = shape === "parts" ? [{ type: "text", text: block.content.replace(/^Exit code 1\n/, "") }] : `Error: ${block.content}`;
          delete e.toolUseResult;
        }),
        ROOT,
      );
      expect([shape, recapOf(session).checks.map((c) => c.outcome)]).toEqual([shape, ["fail"]]);
    }
  });

  test("the exit code only in toolUseResult: a build that failed with exit code 2", () => {
    const session = parseClaudeTranscript(
      claudeLines((e) => {
        const use = e.message?.content?.find?.((b: any) => b?.id === "toolu_02Test");
        if (use) use.input.command = "npm run build";
        const block = resultOf(e, "toolu_02Test");
        if (!block) return;
        block.content = "src/sum.ts(2,10): error TS2304: Cannot find name 'round'.";
        e.toolUseResult = `Error: Exit code 2\n${block.content}`;
      }),
      ROOT,
    );
    expect(recapOf(session).checks.map((c) => [c.kind, c.outcome, c.why])).toEqual([["build", "fail", "exit code 2"]]);
  });

  test("no exit code and no summary, but npm's own failure lines: it ran and failed", () => {
    const session = parseClaudeTranscript(
      claudeLines((e) => {
        const block = resultOf(e, "toolu_02Test");
        if (!block) return;
        block.content = "npm error Missing script: \"test\"\nnpm error\nnpm error To see a list of scripts, run:\nnpm error   npm run";
        delete e.toolUseResult;
      }),
      ROOT,
    );
    const recap = recapOf(session);
    expect(recap.checks.map((c) => [c.kind, c.outcome, c.why])).toEqual([["test", "fail", "its result is marked as an error"]]);
    expect(recap.failedCommands).toBe(1);
    expect(testsItem(session).status).toBe("look");
  });

  test("a passing run is still a pass", () => {
    const session = parseClaudeTranscript(
      claudeLines((e) => {
        const block = resultOf(e, "toolu_02Test");
        if (!block) return;
        block.content = "\n> demo-app@1.0.0 test\n> jest\n\nTests:       3 passed, 3 total";
        delete block.is_error;
        e.toolUseResult = { stdout: block.content, stderr: "", interrupted: false, isImage: false };
      }),
      ROOT,
    );
    expect(recapOf(session).checks.map((c) => [c.outcome, c.why])).toEqual([["pass", "the test runner's summary"]]);
    expect(recapOf(session).failedCommands).toBe(0);
  });
});

describe("Codex: a failed test run that outlasts its first output", () => {
  const rollout = () => fixture("codex-exec-failed-test.jsonl");

  test("the run ends in a write_stdin poll's output: its exit code and summary count", () => {
    const session = parseCodexTranscript(rollout(), ROOT);
    const recap = recapOf(session);
    expect(recap.checks.map((c) => [c.kind, c.outcome, c.why, c.command])).toEqual([
      ["test", "fail", "the test runner's summary", "npm test"],
      ["lint", "fail", "exit code 2", "npm run lint"],
    ]);
    expect(recap.failedCommands).toBe(2);
    expect(testsItem(session).detail).toBe("The last test run failed (the test runner's summary).");
  });

  test("a command Codex could not start never ran", () => {
    const runs = parseCodexTranscript(rollout(), ROOT).touches.filter((t) => t.kind === "run");
    expect(runs.map((t) => [t.command, t.exit, t.notRun === true])).toEqual([
      ["npm test", 1, false],
      ["npm run lint", 2, false],
      ["npm run build", undefined, true],
    ]);
  });

  test("still running when the rollout ends: unknown; a poll of a session nothing started is ignored", () => {
    const cut = rollout().split("\n").filter((line) => !line.includes("call_poll2")).join("\n");
    const stray = JSON.stringify({ timestamp: "2026-12-20T10:01:00.000Z", type: "response_item", payload: { type: "function_call", name: "write_stdin", arguments: JSON.stringify({ session_id: 999, chars: "" }), call_id: "call_stray" } });
    const strayOut = JSON.stringify({ timestamp: "2026-12-20T10:01:01.000Z", type: "response_item", payload: { type: "function_call_output", call_id: "call_stray", output: "Chunk ID: 1\nWall time: 0.1 seconds\nProcess exited with code 0\nOutput:\nTests: 9 passed, 9 total\n" } });
    const recap = recapOf(parseCodexTranscript([cut, stray, strayOut].join("\n"), ROOT));
    expect(recap.checks.map((c) => [c.kind, c.outcome, c.why])).toEqual([
      ["test", "unknown", "no result recorded"],
      ["lint", "fail", "exit code 2"],
    ]);
  });
});
