import { afterAll, describe, expect, test } from "bun:test";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { searchSessions, searchText, searchTokens, countMatches } from "../src/session-search.ts";
import { createServer } from "../src/server.ts";
import { AtlasStore } from "../src/store.ts";
import { removeTempDir } from "./support/tmp.ts";

// Synthetic sessions in three Claude Code transcripts and one Codex rollout (the shapes the
// readers already parse; no real session content). The prompt is the session's first prompt,
// the only one a reader records.
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-search-")));
afterAll(() => removeTempDir(tmp));

const REPO = path.join(tmp, "repo");
const OTHER = path.join(tmp, "other");
const CONFIG = path.join(tmp, "claude");
const CODEX = path.join(tmp, "codex");
const ENV = { CLAUDE_CONFIG_DIR: CONFIG, CODEX_HOME: CODEX };
const FOLDER = path.join(CONFIG, "projects", REPO.replace(/[^A-Za-z0-9]/g, "-"));
fs.mkdirSync(FOLDER, { recursive: true });
fs.mkdirSync(REPO, { recursive: true });
fs.mkdirSync(OTHER, { recursive: true });

let n = 0;
/** A tool call and its result, as Claude Code writes them. */
function call(session: string, name: string, input: object, at: string, toolUseResult?: object, error = false): string[] {
  const id = `toolu_${++n}`;
  const base = { cwd: REPO, sessionId: session, timestamp: at };
  return [
    JSON.stringify({ ...base, type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] } }),
    JSON.stringify({ ...base, type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "ok", ...(error ? { is_error: true } : {}) }] }, toolUseResult }),
  ];
}
const patch = (plus: number, minus: number) => ({ structuredPatch: [{ lines: [...Array(plus).fill("+a"), ...Array(minus).fill("-b")] }] });
const prompt = (session: string, text: string, at: string) =>
  JSON.stringify({ type: "user", cwd: REPO, sessionId: session, timestamp: at, message: { role: "user", content: text } });

function writeClaude(id: string, lines: string[], mtime: Date): void {
  const file = path.join(FOLDER, `${id}.jsonl`);
  fs.writeFileSync(file, lines.join("\n") + "\n");
  fs.utimesSync(file, mtime, mtime);
}

// Oldest: a prompt with a secret, an edit in src/auth, a command with a token.
writeClaude(
  "aaaa1111-login",
  [
    prompt("aaaa1111-login", "Please fix the Login flow. API_KEY=sk-live-abcdefghijklmnop1234", "2026-12-20T10:00:00.000Z"),
    ...call("aaaa1111-login", "Edit", { file_path: path.join(REPO, "src/auth/login.ts") }, "2026-12-20T10:01:00.000Z", patch(1, 1)),
    ...call("aaaa1111-login", "Bash", { command: "npm test -- --token=supersecret123456" }, "2026-12-20T10:02:00.000Z", {}),
  ],
  new Date("2026-12-20T10:05:00Z"),
);
// Middle: a unicode prompt, three files whose paths hold "auth", a command whose URL holds it.
writeClaude(
  "bbbb2222-docs",
  [
    prompt("bbbb2222-docs", "Café crème: 東京のログイン画面を直して", "2026-12-21T10:00:00.000Z"),
    ...call("bbbb2222-docs", "Write", { file_path: path.join(REPO, "docs/auth.md"), content: "x\n" }, "2026-12-21T10:01:00.000Z", { type: "create", ...patch(1, 0) }),
    ...call("bbbb2222-docs", "Write", { file_path: path.join(REPO, "src/auth/a.ts"), content: "a\n" }, "2026-12-21T10:02:00.000Z", { type: "create", ...patch(1, 0) }),
    ...call("bbbb2222-docs", "Write", { file_path: path.join(REPO, "src/auth/b.ts"), content: "b\n" }, "2026-12-21T10:03:00.000Z", { type: "create", ...patch(1, 0) }),
    ...call("bbbb2222-docs", "Bash", { command: "curl https://user:hunter2@example.com/auth" }, "2026-12-21T10:04:00.000Z", {}),
  ],
  new Date("2026-12-21T10:05:00Z"),
);

// Newest: a Codex rollout: a login prompt, an apply_patch in src/auth, a test command.
const DAY = path.join(CODEX, "sessions", "2026", "12", "22");
fs.mkdirSync(DAY, { recursive: true });
const CODEX_ID = "019b0000-0000-0000-0000-00000000c001";
const codexLine = (type: string, payload: object, s: number) =>
  JSON.stringify({ timestamp: new Date(Date.UTC(2026, 11, 22, 9, 0, s)).toISOString(), type, payload });
const codexFile = path.join(DAY, `rollout-2026-12-22T09-00-00-${CODEX_ID}.jsonl`);
fs.writeFileSync(
  codexFile,
  [
    codexLine("session_meta", { id: CODEX_ID, session_id: CODEX_ID, cwd: REPO, timestamp: "2026-12-22T09:00:00.000Z" }, 0),
    codexLine("event_msg", { type: "user_message", message: "refactor the LOGIN screen" }, 1),
    codexLine("response_item", { type: "custom_tool_call", call_id: "c1", name: "apply_patch", input: `*** Begin Patch\n*** Update File: ${REPO}/src/auth/login.ts\n@@\n-a\n+b\n*** End Patch` }, 2),
    codexLine("response_item", { type: "custom_tool_call_output", call_id: "c1", output: "Success. Updated the following files:\nM src/auth/login.ts\n" }, 3),
    codexLine("response_item", { type: "function_call", call_id: "c2", name: "exec_command", arguments: JSON.stringify({ cmd: "npm test" }) }, 4),
    codexLine("response_item", { type: "function_call_output", call_id: "c2", output: "Process exited with code 0\nOutput:\n" }, 5),
  ].join("\n") + "\n",
);
fs.utimesSync(codexFile, new Date("2026-12-22T09:10:00Z"), new Date("2026-12-22T09:10:00Z"));

describe("search text and matching", () => {
  test("tokens split on whitespace, lowercased and deduped", () => {
    expect(searchTokens("  Fix   LOGIN login ")).toEqual(["fix", "login"]);
    expect(searchTokens("")).toEqual([]);
  });

  test("all tokens must appear; the count is every occurrence", () => {
    expect(countMatches("Login login LOGIN", ["login"])).toBe(3);
    expect(countMatches("Login login LOGIN", ["login", "fix"])).toBe(0);
    expect(countMatches("fix the login", ["fix", "login"])).toBe(2);
    expect(countMatches("Café", ["café"])).toBe(1);
    expect(countMatches("", ["x"])).toBe(0);
  });
});

describe("vibe-atlas search across sessions", () => {
  test("substring search is case-insensitive and covers prompts, edited paths and commands", async () => {
    const result = await searchSessions({ query: "login", folder: REPO, env: ENV });
    expect(result.sessions).toBe(3);
    expect(result.matched).toBe(2);
    expect(result.total).toBe(4);
    expect(result.hits.map((h) => `${h.session}:${h.kind}`)).toEqual([
      // Newest first among equal counts; prompt before file within a session.
      `${CODEX_ID}:prompt`,
      `${CODEX_ID}:file`,
      "aaaa1111-login:prompt",
      "aaaa1111-login:file",
    ]);
    const promptHit = result.hits[0]!;
    expect(promptHit.agent).toBe("codex");
    expect(promptHit.text).toBe("refactor the LOGIN screen");
    expect(promptHit.matches).toBe(1);
    expect(promptHit.title.length).toBeGreaterThan(0);
    expect(result.hits[2]!.text).toContain("Login");
    expect(result.hits[3]!.text).toBe("src/auth/login.ts");
  });

  test("ranked by number of matches, then newest", async () => {
    const result = await searchSessions({ query: "auth", folder: REPO, env: ENV });
    expect(result.hits.map((h) => `${h.session}:${h.kind}:${h.matches}`)).toEqual([
      // Three file paths hold "auth": the file hit counts 3 and leads.
      "bbbb2222-docs:file:3",
      `${CODEX_ID}:file:1`,
      "bbbb2222-docs:command:1",
      "aaaa1111-login:file:1",
    ]);
    expect(result.hits[0]!.text).toContain("src/auth/");
  });

  test("unicode is matched without case folding surprises", async () => {
    for (const query of ["CAFÉ", "café", "東京", "ログイン"]) {
      const result = await searchSessions({ query, folder: REPO, env: ENV });
      expect(result.total).toBe(1);
      expect(result.hits[0]).toMatchObject({ session: "bbbb2222-docs", kind: "prompt" });
      expect(result.hits[0]!.snippet).toContain(query === "CAFÉ" || query === "café" ? "Café" : query);
    }
  });

  test("--agent keeps one agent's sessions", async () => {
    const codex = await searchSessions({ query: "login", folder: REPO, agent: "codex", env: ENV });
    expect(codex.hits.every((h) => h.agent === "codex")).toBe(true);
    expect(codex.sessions).toBe(1);
    const cursor = await searchSessions({ query: "login", folder: REPO, agent: "cursor", env: ENV });
    expect(cursor.sessions).toBe(0);
    expect(cursor.hits).toEqual([]);
  });

  test("--folder limits to sessions recorded for that folder", async () => {
    const other = await searchSessions({ query: "login", folder: OTHER, env: ENV });
    expect(other.sessions).toBe(0);
    expect(other.total).toBe(0);
    expect(searchText(other)).toContain('No prompt, file path or command');
    expect(searchText(other)).toContain('"login"');
  });

  test("--limit keeps the best N hits; the total still says how many matched", async () => {
    const limited = await searchSessions({ query: "auth", folder: REPO, env: ENV, limit: 1 });
    expect(limited.hits).toHaveLength(1);
    expect(limited.hits[0]!.session).toBe("bbbb2222-docs");
    expect(limited.hits[0]!.matches).toBe(3);
    expect(limited.total).toBe(4);
    expect(searchText(limited)).toContain("Showing the best 1 of 4 hits");
  });

  test("secrets are masked in the text and snippet, and never ride in the JSON", async () => {
    const result = await searchSessions({ query: "sk-live", folder: REPO, env: ENV });
    expect(result.total).toBe(1);
    const hit = result.hits[0]!;
    expect(hit.text).not.toContain("sk-live");
    expect(hit.snippet).not.toContain("sk-live");
    expect(JSON.stringify(result.hits)).not.toContain("sk-live");
    expect(hit.text).toContain("API_KEY=***");
    const command = await searchSessions({ query: "token", folder: REPO, env: ENV });
    expect(command.hits[0]!.text).not.toContain("supersecret123456");
  });

  test("JSON shape: query, scope, counts and one record per hit", async () => {
    const result = await searchSessions({ query: "login", folder: REPO, env: ENV, limit: 2 });
    const parsed = JSON.parse(JSON.stringify(result)) as Record<string, unknown>;
    expect(parsed).toMatchObject({ query: "login", agent: "auto", folder: REPO, sessions: 3, matched: 2, total: 4 });
    expect(Array.isArray(parsed.hits)).toBe(true);
    expect((parsed.hits as Record<string, unknown>[])[0]).toMatchObject({
      session: CODEX_ID,
      agent: "codex",
      kind: "prompt",
      matches: 1,
      text: "refactor the LOGIN screen",
    });
    expect(typeof (parsed.hits as Record<string, unknown>[])[0]!.modified).toBe("number");
    expect(typeof (parsed.hits as Record<string, unknown>[])[0]!.snippet).toBe("string");
    expect(typeof parsed.ms).toBe("number");
  });

  test("machine-wide search finds the folders its readers name (no --folder)", async () => {
    const result = await searchSessions({ query: "Café", agent: "claude-code", env: ENV, folders: 10 });
    expect(result.sessions).toBe(2);
    expect(result.total).toBe(1);
    expect(result.hits[0]!.session).toBe("bbbb2222-docs");
  });

  test("a machine-wide search says what it skipped, even when nothing matched", () => {
    const text = searchText({ query: "zzyzx", agent: "auto", sessions: 25, matched: 0, total: 0, hits: [], ms: 5, skipped: 2 });
    expect(text).toContain("No prompt, file path or command");
    expect(text).toContain("Skipped 2 transcripts larger than 25 MB");
  });

  test("the text rendering names the session, agent, kind, title, snippet and count", async () => {
    const result = await searchSessions({ query: "login", folder: REPO, env: ENV, limit: 1 });
    const text = searchText(result);
    expect(text).toContain(`Search for "login" in 3 sessions`);
    expect(text).toContain("2 sessions");
    expect(text).toContain("4 hits");
    expect(text).toContain("prompt");
    expect(text).toContain("Codex");
    expect(text).toContain(CODEX_ID);
    expect(text).toContain("1 match");
    expect(text).toContain("refactor the LOGIN screen");
    expect(text).toContain("Showing the best 1 of 4 hits");
  });
});

describe("search_sessions (MCP)", () => {
  test("the tool is listed and searches a folder's sessions", async () => {
    const previous = process.env.CLAUDE_CONFIG_DIR;
    process.env.CLAUDE_CONFIG_DIR = CONFIG;
    const store = await AtlasStore.create(REPO, { cacheMs: 60_000 });
    const server = createServer({ store, loadUi: async () => "<html></html>" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const client = new Client({ name: "search-test", version: "0.0.0" });
    try {
      await client.connect(clientSide);
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name)).toContain("search_sessions");
      const result = (await client.callTool({ name: "search_sessions", arguments: { query: "login", path: REPO, agent: "claude-code" } })) as {
        content: { type: string; text?: string }[];
        structuredContent?: Record<string, unknown>;
        isError?: boolean;
      };
      expect(result.isError ?? false).toBe(false);
      const text = result.content.map((c) => c.text ?? "").join("\n");
      expect(text).toContain("Search for \"login\"");
      expect(text).toContain("aaaa1111-login");
      expect(result.structuredContent).toMatchObject({ query: "login", agent: "claude-code" });
      expect((result.structuredContent!.hits as unknown[]).length).toBeGreaterThan(0);
      const none = (await client.callTool({ name: "search_sessions", arguments: { query: "zzyzx", path: REPO, agent: "claude-code" } })) as {
        content: { type: string; text?: string }[];
      };
      expect(none.content.map((c) => c.text ?? "").join("\n")).toContain("No prompt, file path or command");
    } finally {
      await client.close();
      await server.close();
      if (previous === undefined) delete process.env.CLAUDE_CONFIG_DIR;
      else process.env.CLAUDE_CONFIG_DIR = previous;
    }
  }, 30_000);
});
