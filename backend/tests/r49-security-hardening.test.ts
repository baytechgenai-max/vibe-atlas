/**
 * Round-49 security hardening: stored injection in the Markdown export, spreadsheet formulas in
 * the CSV, secret-redaction gaps, regex backtracking (ReDoS) on hostile input, global prototype
 * pollution through a VS Code chat session, and the size / item limits of `import`.
 *
 * Every test here pins one fix: the assertions on the escapes, masking and masking shapes fail on
 * the pre-fix source, the timing bounds fail there (the old patterns take tens of seconds on the
 * inputs used), and the limits refuse where the old code read everything.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { confHistoryFile } from "../src/aider-session.ts";
import { workspaceFields } from "../src/copilot-session.ts";
import { parseCodebuffSession } from "../src/codebuff-session.ts";
import { parseCodexTranscript } from "../src/codex-session.ts";
import { crushRunEnd } from "../src/crush-session.ts";
import { parseAtlasExport } from "../src/export-import.ts";
import { forgePrompt } from "../src/forge-session.ts";
import { isGeminiSession } from "../src/gemini-session.ts";
import { mdCell, mdCode, mdCodeInline } from "../src/html-doc.ts";
import { exitCodeNotice } from "../src/omp-session.ts";
import { exportMarkdown } from "../src/recap-markdown.ts";
import { buildRecap, redactSecrets, stripTaskWrapper, trimEndWhitespace } from "../src/session-recap.ts";
import { csvField, csvRecord, SESSIONS_CSV_HEADER } from "../src/session-csv.ts";
import { replayLog } from "../src/vscode-chat-session.ts";
import { removeTempDir } from "./support/tmp.ts";

const ROOT = path.resolve(path.sep, "work", "app");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-r49-security-"));
afterAll(() => removeTempDir(tmp));

function isolatedEnv(home: string): Record<string, string | undefined> {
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

const CLI = path.join(import.meta.dir, "..", "src", "index.ts");

describe("recap --markdown: a file name cannot close its code span or break the table", () => {
  const mdFor = (file: string) => exportMarkdown(buildRecap({ id: "x", toolCalls: 1, subagents: 0, touches: [{ tool: "Edit", kind: "edit", paths: [`${ROOT}/${file}`], added: 1, removed: 0 }] }, [ROOT]), { home: "/nonexistent-home" });

  test("two backticks in a path are fenced by a longer run, never closed early", () => {
    const md = mdFor("x``<img src=x onerror=alert(1)>``.ts");
    // The code span holding the path must be fenced by ``` (one more than the inner `` run), so
    // the <img …> stays inside the code span as text.
    expect(md).toContain("| ``` x``<img src=x onerror=alert(1)>``.ts ``` |");
    expect(md).not.toContain("| `` x``");
  });

  test("a carriage return or newline in a path cannot start a new table row", () => {
    for (const name of ["a\rb.ts", "a\n## injected\nb.ts", "a\r\n- item"]) {
      const md = mdFor(name);
      expect(md).not.toContain("\r");
      const lines = md.split("\n");
      // No row starts with what the name tried to inject, and the file is one whole table row.
      expect(lines.some((line) => line.startsWith("## injected") || line.startsWith("- item"))).toBe(false);
      const rows = lines.filter((line) => line.startsWith("| `"));
      expect(rows.length).toBe(1);
      expect(rows[0]!.endsWith(" | 1 | 0 |  |")).toBe(true);
    }
  });

  test("mdCell, mdCode and mdCodeInline keep the same guarantees", () => {
    expect(mdCell("a\r\nb")).toBe("a b");
    expect(mdCell("a\rb")).toBe("a b");
    expect(mdCode("x``y")).toBe("``` x``y ```");
    expect(mdCodeInline("x``y")).toBe("``` x``y ```");
    expect(mdCodeInline("a\r\nb")).toBe("`a b`");
    expect(mdCodeInline(" `a` ")).toBe("``  `a`  ``");
  });
});

describe("CSV: a title cannot become a spreadsheet formula", () => {
  test("cells starting with = + - @ tab or CR are written as plain text", () => {
    expect(csvField("=HYPERLINK(\"http://evil/\",\"click\")")).toBe("\"'=HYPERLINK(\"\"http://evil/\"\",\"\"click\"\")\"");
    expect(csvField("=1+1")).toBe("'=1+1");
    expect(csvField("+SUM(A1)")).toBe("'+SUM(A1)");
    expect(csvField("-2+3")).toBe("'-2+3");
    expect(csvField("@SUM(1,2)")).toBe('"\'@SUM(1,2)"');
    expect(csvField("\tcmd")).toBe("'\tcmd");
    expect(csvField("\rcmd")).toBe(`"'\rcmd"`);
    // Ordinary text and numbers stay as they were.
    expect(csvField("plain")).toBe("plain");
    expect(csvField(42)).toBe("42");
    expect(csvField(0)).toBe("0");
    expect(csvField("with space")).toBe("with space");
    expect(csvRecord([...SESSIONS_CSV_HEADER])).toBe("id,agent,title,started,ended,prompts,files,commands");
  });
});

describe("secret redaction: shapes beyond the existing masks", () => {
  // The token-shaped fixtures are assembled at run time so GitHub secret scanning (push protection) does not
  // mistake these fake strings for real credentials in the committed file.
  const tok = (...parts: string[]): string => parts.join("");
  const whsec = tok("whsec_", "abcdefghijklmnopqrstuvwxyz", "012345");
  const googleKey = tok("AIza", "SyA1234567890", "abcdefghijklmnopqrstuv");
  const hfToken = tok("hf_", "abcdefghijklmnopqrstuvwxyz", "ABCDEFGH");
  const awsKey = tok("ASIA", "IOSFODNN7EXAMPLE");
  const shopifyToken = tok("shpat_", "0123456789abcdef", "0123456789abcdef");
  const squareToken = tok("sq0atp-", "ABCDEFGHIJ", "KLMNOPQRSTUV");
  test.each([
    ["Stripe webhook secret", `curl -X POST https://api.stripe.com/webhooks --data k=${whsec}`, whsec],
    ["Google API key", `export GOOGLE_KEY=${googleKey}`, googleKey],
    ["Hugging Face token", `huggingface-cli login --token ${hfToken}`, hfToken],
    ["AWS temporary key", `aws s3 ls --access-key ${awsKey}`, awsKey],
    ["Shopify admin token", `shopify theme push --password ${shopifyToken}`, shopifyToken],
    ["Square access token", `curl -H 'Authorization: Bearer ${squareToken}' https://x`, squareToken],
    ["x-api-key header", "curl -H 'x-api-key: mysecretvalue123' https://example.com", "mysecretvalue123"],
    ["x-auth-token header", "curl -H 'x-auth-token: abcdef123456' https://example.com", "abcdef123456"],
    ["curl -u user:password", "curl -u admin:hunter2 https://example.com", "hunter2"],
    ["PEM private key block", "echo '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----' > key.pem", "MIIEowIBAAKCAQEA"],
  ])("%s", (_name, command, secret) => {
    expect(redactSecrets(command)).not.toContain(secret);
  });

  test("ordinary commands are still left alone", () => {
    for (const command of ["git push --force origin main", "rm -rf dist build", "docker run -u 1000 app", "npm publish --access public", "git commit -m 'fix login' --no-verify"]) {
      expect(redactSecrets(command)).toBe(command);
    }
  });
});

describe("VS Code chat session replay: no prototype pollution", () => {
  test("keys naming __proto__/constructor are own data properties, never the prototype chain", () => {
    const log = [
      JSON.stringify({ kind: 0, v: {} }),
      JSON.stringify({ k: ["__proto__", "polluted"], kind: 1, v: "YES" }),
      JSON.stringify({ k: ["constructor", "prototype", "polluted2"], kind: 1, v: "YES2" }),
      JSON.stringify({ k: ["__proto__"], kind: 1, v: { requests: [] } }),
      JSON.stringify({ k: ["a"], kind: 1, v: {} }),
      JSON.stringify({ k: ["a", "b"], kind: 1, v: 1 }),
    ].join("\n");
    const state = replayLog(log) as Record<string, unknown>;
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).polluted2).toBeUndefined();
    expect(Object.getPrototypeOf(state)).toBe(Object.prototype);
    expect(Object.prototype.hasOwnProperty.call(state, "__proto__")).toBe(true);
    expect((state.a as Record<string, unknown>).b).toBe(1);
    // A real nested edit still applies: kind 2 appends to a list at an own key.
    const nested = [
      JSON.stringify({ kind: 0, v: { items: [1] } }),
      JSON.stringify({ k: ["items"], kind: 2, i: 1, v: [2, 3] }),
      JSON.stringify({ k: ["items"], kind: 3 }),
    ].join("\n");
    const out = replayLog(nested) as { items?: number[] };
    expect(out.items).toBeUndefined();
  });
});

describe("import: file size and item-count limits", () => {
  test("a document with an array over the item cap is a plain field error", () => {
    const doc = {
      kind: "session",
      version: 1,
      generatedAt: 1,
      folder: "f",
      title: "t",
      source: "claude-code",
      agentName: "Claude Code",
      session: { id: "s", start: null, end: null, durationMs: null, toolCalls: 0, subagents: 0, commands: 0, failedCommands: 0, failedEdits: 0 },
      edited: [],
      byCommands: [],
      outside: [],
      touched: { added: 0, removed: 0, areas: [], reads: { files: 0, searches: 0, outsideFiles: 0, areas: [] } },
      worthALook: [],
      review: { look: 0, ok: 0, unknown: 0, items: [] },
      notes: Array.from({ length: 100_001 }, () => ""),
    };
    expect(() => parseAtlasExport(JSON.stringify(doc))).toThrow(/notes has 100,001 items; the most is 100,000\./);
    // At the cap it is accepted.
    doc.notes = Array.from({ length: 100_000 }, () => "");
    expect(parseAtlasExport(JSON.stringify(doc)).kind).toBe("export");
  }, 30_000);

  test("the CLI refuses a file over 25 MB before reading it into memory", () => {
    const home = path.join(tmp, "home-import");
    fs.mkdirSync(home, { recursive: true });
    const env = { ...isolatedEnv(home), TZ: "UTC" };
    const big = path.join(tmp, "too-big.json");
    fs.writeFileSync(big, "{" + " ".repeat(25 * 1024 * 1024));
    const run = spawnSync(process.execPath, [CLI, "import", big], { env, encoding: "utf8", cwd: tmp, timeout: 60_000 });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("larger than 25 MB");
    expect(run.stderr).not.toMatch(/TypeError|RangeError|    at /);
    expect(run.stderr.split("\n").filter(Boolean).length).toBe(1);
    // A small file is still read as before.
    const small = path.join(tmp, "small.json");
    fs.writeFileSync(
      small,
      JSON.stringify({
        kind: "session",
        version: 1,
        generatedAt: 1,
        folder: "f",
        title: "t",
        source: "claude-code",
        agentName: "Claude Code",
        session: { id: "s", start: null, end: null, durationMs: null, toolCalls: 0, subagents: 0, commands: 0, failedCommands: 0, failedEdits: 0 },
        edited: [],
        byCommands: [],
        outside: [],
        touched: { added: 0, removed: 0, areas: [], reads: { files: 0, searches: 0, outsideFiles: 0, areas: [] } },
        worthALook: [],
        review: { look: 0, ok: 0, unknown: 0, items: [] },
        notes: [],
      }),
    );
    expect(spawnSync(process.execPath, [CLI, "import", small], { env, encoding: "utf8", cwd: tmp, timeout: 60_000 }).status).toBe(0);
  }, 60_000);
});

describe("ReDoS: hostile long input is handled in linear time", () => {
  const timed = (fn: () => unknown): number => {
    const t0 = performance.now();
    fn();
    return performance.now() - t0;
  };

  test("redactSecrets: a long hyphenated run (no secret) is scanned once", () => {
    for (const chain of ["a-".repeat(80_000), "a/".repeat(80_000), "foo-bar-".repeat(20_000)]) {
      // 160,000+ characters that look like a key run: one linear pass, left alone.
      expect(timed(() => expect(redactSecrets(chain)).toBe(chain))).toBeLessThan(6000);
    }
  }, 30_000);

  test("mdCell/mdCode/mdCodeInline: a long whitespace run without a line break", () => {
    const spaces = " ".repeat(150_000);
    const elapsed = timed(() => {
      expect(mdCell(spaces)).toBe(spaces);
      expect(mdCode(spaces).length).toBeGreaterThan(spaces.length);
      expect(mdCodeInline(spaces).length).toBeGreaterThan(spaces.length);
    });
    expect(elapsed).toBeLessThan(6000);
  }, 30_000);

  test("aider .aider.conf.yml value, Forge prompt, Crush output, exit-code notice", () => {
    const run = "a" + " ".repeat(150_000) + "b";
    const elapsed = timed(() => {
      expect(confHistoryFile(`chat-history-file: ${run}`)).toBe(run);
      expect(forgePrompt(run)).toBe(run);
      expect(crushRunEnd(run).output).toBe(run);
      expect(exitCodeNotice(run)).toBeUndefined();
      expect(trimEndWhitespace(run)).toBe(run);
      expect(stripTaskWrapper(run)).toBe(run);
    });
    expect(elapsed).toBeLessThan(6000);
  }, 30_000);

  test("Codebuff edit output and Codex exec output full of newlines/indentation", () => {
    const blank = "\n".repeat(40_000) + " ".repeat(110_000);
    const elapsed = timed(() => {
      const messages = [
        {
          id: "m1",
          role: "assistant",
          blocks: [{ type: "tool", toolCallId: "e1", toolName: "str_replace", input: { path: "a.ts", replacements: [{ oldString: "a", newString: "b" }] }, output: blank }],
        },
      ];
      expect(parseCodebuffSession(messages as never, ROOT).touches.length).toBe(1);
      const at = "2026-01-01T00:00:00Z";
      const line = (o: unknown) => JSON.stringify(o);
      const transcript = [
        line({ timestamp: at, type: "session_meta", payload: { id: "s", session_id: "s", cwd: ROOT, timestamp: at } }),
        line({ timestamp: at, type: "response_item", payload: { type: "function_call", call_id: "c1", name: "exec_command", arguments: JSON.stringify({ cmd: "x" }) } }),
        line({ timestamp: at, type: "response_item", payload: { type: "function_call_output", call_id: "c1", output: "\t".repeat(150_000) } }),
      ].join("\n");
      expect(parseCodexTranscript(transcript, ROOT).toolCalls).toBe(1);
    });
    expect(elapsed).toBeLessThan(6000);
  }, 30_000);

  test("Copilot workspace.yaml value with a long blank run", () => {
    const value = "a" + " ".repeat(150_000) + "b";
    expect(timed(() => expect(workspaceFields(`cwd: ${value}`).cwd).toBe(value))).toBeLessThan(6000);
  }, 30_000);

  test("Gemini session probe: a header block of whitespace", async () => {
    const file = path.join(tmp, "gemini-head.jsonl");
    fs.writeFileSync(file, " ".repeat(60_000) + "\n{\"sessionId\":\"s\",\"projectHash\":\"h\"}\n");
    const elapsed = await (async () => {
      const t0 = performance.now();
      expect(await isGeminiSession(file)).toBe(false);
      return performance.now() - t0;
    })();
    expect(elapsed).toBeLessThan(1500);
  }, 30_000);
});

describe("task wrapper and trailing whitespace helpers keep their results", () => {
  test("stripTaskWrapper and trimEndWhitespace", () => {
    expect(stripTaskWrapper("<task> fix it </task>")).toBe("fix it");
    expect(stripTaskWrapper("<task>fix</task>")).toBe("fix");
    expect(stripTaskWrapper("plain </task>")).toBe("plain");
    expect(stripTaskWrapper("<task> lead")).toBe("lead");
    expect(stripTaskWrapper("a\n</task>")).toBe("a");
    expect(trimEndWhitespace("a \t\r\n")).toBe("a");
    expect(trimEndWhitespace("  ")).toBe("");
    expect(trimEndWhitespace("a b")).toBe("a b");
  });
});
