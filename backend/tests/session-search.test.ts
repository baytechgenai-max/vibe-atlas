import { afterAll, describe, expect, test } from "bun:test";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { HELP, parseArgs } from "../src/cli.ts";
import {
  searchHtml,
  searchMarkdown,
  searchSessions,
  searchText,
  searchTokens,
  countMatches,
  type SearchResult,
} from "../src/session-search.ts";
import { createServer } from "../src/server.ts";
import { AtlasStore } from "../src/store.ts";
import { removeTempDir } from "./support/tmp.ts";
import { scrub } from "../src/recap-export.ts";
import { mdCell } from "../src/activity-digest.ts";

// Synthetic sessions in three Claude Code transcripts and one Codex rollout (the shapes the
// readers already parse; no real session content). The prompt is the session's first prompt,
// the only one a reader records.
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-search-")));
afterAll(() => removeTempDir(tmp));

const REPO = path.join(tmp, "repo");
/** The folder as searchMarkdown/searchHtml show it (the home folder written ~, so a temp folder under the Windows user profile reads ~\AppData\...). */
const HOME_ME = "/Users/me";
const shown = (p: string): string => scrub(p, HOME_ME);
const OTHER = path.join(tmp, "other");
const CONFIG = path.join(tmp, "claude");
const CODEX = path.join(tmp, "codex");
const ENV = { CLAUDE_CONFIG_DIR: CONFIG, CODEX_HOME: CODEX };
/** An empty home for the CLI runs, so no other agent's real sessions can be read. */
const EMPTY_HOME = path.join(tmp, "empty-home");
fs.mkdirSync(EMPTY_HOME, { recursive: true });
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

describe("search as a file: Markdown and HTML", () => {
  const NOW = Date.UTC(2026, 11, 26, 12, 0, 0);
  const CLI = path.join(import.meta.dir, "..", "src", "index.ts");
  const CLI_ENV = { ...process.env, CLAUDE_CONFIG_DIR: CONFIG, CODEX_HOME: CODEX, HOME: EMPTY_HOME };
  const localDay = (ms: number): string => {
    const d = new Date(ms);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };
  const localStamp = (ms: number): string => `${localDay(ms)} ${new Date(ms).toTimeString().slice(0, 5)}`;
  const periodOf = (result: SearchResult): string => {
    const times = result.hits.map((h) => h.start ?? h.modified);
    const from = localDay(Math.min(...times));
    const to = localDay(Math.max(...times));
    return from === to ? from : `${from} to ${to}`;
  };

  test("Markdown and HTML carry the query, folder, period, scope and each ranked hit", async () => {
    const result = await searchSessions({ query: "login", folder: REPO, env: ENV });
    const period = periodOf(result);
    expect(period).toMatch(/^\d{4}-\d{2}-\d{2}( to \d{4}-\d{2}-\d{2})?$/);

    const md = searchMarkdown(result, { version: "9.9.9", home: "/Users/me", now: NOW });
    expect(md.endsWith("\n")).toBe(true);
    expect(md.startsWith('# Search for "login" in ')).toBe(true);
    expect(md).toContain(`# ${mdCell(`Search for "login" in ${shown(REPO)}`)}`);
    expect(md).toContain("- **Query:** `login`");
    expect(md).toContain(`- **Folder:** \`${shown(REPO)}\``);
    expect(md).toContain(`- **Period:** ${period}`);
    expect(md).toContain("- **Agent:** all agents");
    expect(md).toContain("- **Hits:** 4 hits in 2 sessions · 3 sessions searched");
    expect(md).toContain("## Hits");
    expect(md).toContain("| # | Time | Agent | Session | Kind | Matches | Title | Snippet |");
    // Ranked order: Codex prompt and file first, then the older Claude Code session.
    const first = result.hits[0]!;
    expect(md).toContain(`| 1 | ${localStamp(first.start ?? first.modified)} | Codex | \`${CODEX_ID}\` | prompt | 1 |`);
    expect(md.indexOf(CODEX_ID)).toBeLessThan(md.indexOf("aaaa1111-login"));
    expect(md).toContain("refactor the LOGIN screen");
    expect(md).toContain("| file | 1 |");
    // The masked matching snippet: the secret is gone in both the text and the snippet.
    expect(md).toContain("API\\_KEY=\\*\\*\\*");
    expect(md).not.toContain("sk-live");
    expect(md).not.toContain("supersecret123456");
    expect(md).toContain("Made with `vibe-atlas search` 9.9.9 on 2026-12-26.");
    expect(md).toContain("Only recorded prompts, edited file paths and commands are searched");

    const html = searchHtml(result, { version: "9.9.9", home: "/Users/me", now: NOW });
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain(`<title>Search for &quot;login&quot; in ${shown(REPO)}</title>`);
    expect(html).toContain(`<h1>Search for &quot;login&quot; in ${shown(REPO)}</h1>`);
    expect(html).toContain("<tr><th>Query</th><td><code>login</code></td></tr>");
    expect(html).toContain(`<tr><th>Folder</th><td><code>${shown(REPO)}</code></td></tr>`);
    expect(html).toContain(`<tr><th>Period</th><td>${period}</td></tr>`);
    expect(html).toContain("<tr><th>Agent</th><td>all agents</td></tr>");
    expect(html).toContain("<tr><th>Hits</th><td>4 hits in 2 sessions · 3 sessions searched</td></tr>");
    expect(html).toContain('<h2 id="h-hits">Hits</h2>');
    expect(html).toContain("<th>Time</th><th>Agent</th><th>Session</th><th>Kind</th><th class=\"num\">Matches</th><th>Title</th><th>Snippet</th>");
    expect(html).toContain(`<tr><td class="num">1</td><td>${localStamp(first.start ?? first.modified)}</td><td>Codex</td><td class="path">${CODEX_ID}</td><td>prompt</td><td class="num">1</td>`);
    expect(html).toContain("refactor the LOGIN screen");
    expect(html).toContain("API_KEY=***");
    expect(html).not.toContain("sk-live");
    expect(html).not.toContain("supersecret123456");
    expect(html).toContain("Made with <code>vibe-atlas search</code> 9.9.9 on 2026-12-26.");
    expect(html).toContain("This file loads nothing and runs no scripts.");
    // Self-contained: CSP allows only the inline stylesheet by hash; nothing external, no scripts.
    expect(html).toContain("default-src 'none'; style-src 'sha256-");
    expect(html).toContain("base-uri 'none'");
    expect(html).toContain('<meta name="referrer" content="no-referrer">');
    expect(html).not.toMatch(/https?:\/\//i);
    expect(html).not.toContain("<link");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("src=");
    expect(html).not.toContain("url(");
    expect(html).not.toContain("@import");
    expect(html).toContain("@media print");
    expect(html).toContain("@page{margin:16mm}");
    expect(html).toContain("break-inside:avoid");
  });

  test("HTML and Markdown escape markup, write the home folder as ~ and mask secrets", () => {
    const evil: SearchResult = {
      query: "a<b",
      agent: "auto",
      folder: "/Users/me/proj/<script>alert(1)</script>",
      sessions: 1,
      matched: 1,
      total: 1,
      ms: 1,
      hits: [
        {
          session: "s-1",
          agent: "claude-code",
          title: "Fix <script>alert(1)</script> & <b>x</b>",
          modified: new Date(2026, 11, 20, 10, 0).getTime(),
          kind: "prompt",
          text: "t",
          snippet: "use <img src=x onerror=alert(1)> at /Users/me/secret/a.ts token ghp_abcdefghijklmnopqrstuvwxyz0123456789",
          matches: 1,
        },
      ],
    };
    const html = searchHtml(evil, { version: "1.0.0", home: "/Users/me", now: NOW });
    expect(html).not.toContain("<script");
    expect(html).not.toContain("</script");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<b>x</b>");
    expect(html).toContain("Fix &lt;script&gt;alert(1)&lt;/script&gt; &amp; &lt;b&gt;x&lt;/b&gt;");
    expect(html).toContain("~/proj/&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("use &lt;img src=x onerror=alert(1)&gt; at ~/secret/a.ts");
    expect(html).not.toContain("/Users/me");
    expect(html).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789");

    const md = searchMarkdown(evil, { version: "1.0.0", home: "/Users/me", now: NOW });
    expect(md).toContain("\\~/proj/\\<script\\>alert(1)\\</script\\>");
    // Raw markup is escaped everywhere except inside the folder's inline code span.
    expect(md.split("\n").filter((line) => line.includes("<script>"))).toEqual(["- **Folder:** `~/proj/<script>alert(1)</script>`"]);
    expect(md).toContain("Fix \\<script\\>alert(1)\\</script\\> & \\<b\\>x\\</b\\>");
    expect(md).toContain("use \\<img src=x onerror=alert(1)\\> at \\~/secret/a.ts");
    expect(md).not.toContain("/Users/me");
    expect(md).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789");
    expect(md).toContain("~/secret/a.ts");
  });

  test("no results: the message goes in the file, no hits table; agent filter and --limit noted", async () => {
    const none = await searchSessions({ query: "zzyzx", folder: REPO, env: ENV });
    const md = searchMarkdown(none, { version: "9.9.9", home: "/Users/me", now: NOW });
    expect(md).toContain("- **Period:** none");
    expect(md).toContain("- **Hits:** 0 hits in 0 sessions · 3 sessions searched");
    expect(md).toContain(mdCell(`No prompt, file path or command in 3 sessions recorded for ${shown(REPO)} matched "zzyzx".`));
    expect(md).not.toContain("## Hits");
    expect(md).not.toContain("| # | Time |");
    expect(md).toContain("Made with `vibe-atlas search`");

    const html = searchHtml(none, { version: "9.9.9", home: "/Users/me", now: NOW });
    expect(html).toContain('<p class="empty">No prompt, file path or command in 3 sessions recorded for ');
    expect(html).toContain("matched &quot;zzyzx&quot;.</p>");
    expect(html).not.toContain('id="h-hits"');
    expect(html).not.toContain("<th>Time</th>");

    const cursor = await searchSessions({ query: "login", folder: REPO, agent: "cursor", env: ENV });
    expect(searchHtml(cursor, { home: "/Users/me", now: NOW })).toContain("(Cursor only)");
    expect(searchMarkdown(cursor, { home: "/Users/me", now: NOW })).toContain("- **Agent:** Cursor");

    const limited = await searchSessions({ query: "login", folder: REPO, env: ENV, limit: 2 });
    expect(searchMarkdown(limited, { home: "/Users/me", now: NOW })).toContain("- **Hits:** 4 hits in 2 sessions · 3 sessions searched · showing the best 2 of 4 hits");
    expect(searchHtml(limited, { home: "/Users/me", now: NOW })).toContain("showing the best 2 of 4 hits");
  });

  test("CLI flags: search --html / --md, conflicts, file-name examples and help", () => {
    expect(parseArgs(["search", "login", "--folder", ".", "--agent", "codex", "--limit", "5", "--html", "s.html"], {})).toMatchObject({
      command: "search",
      query: "login",
      folder: ".",
      agent: "codex",
      limit: 5,
      htmlFile: "s.html",
      live: false,
    });
    expect(parseArgs(["search", "login", "--md", "s.md"], {})).toMatchObject({ command: "search", mdFile: "s.md" });
    const jsonOnly = parseArgs(["search", "login", "--json"], {});
    expect(jsonOnly).toMatchObject({ command: "search", query: "login", json: true });
    expect(jsonOnly.htmlFile).toBeUndefined();
    expect(jsonOnly.mdFile).toBeUndefined();
    expect(() => parseArgs(["search", "login", "--html", "a.html", "--md", "a.md"], {})).toThrow("give one of --html and --md, once.");
    expect(() => parseArgs(["search", "login", "--html", "a.html", "--json"], {})).toThrow("--json, --html and --md each write the search results; use one.");
    expect(() => parseArgs(["search", "login", "--md", "a.md", "--json"], {})).toThrow("--json, --html and --md each write the search results; use one.");
    expect(() => parseArgs(["search", "login", "--html"], {})).toThrow("--html needs a file name, such as search.html.");
    expect(() => parseArgs(["search", "login", "--md"], {})).toThrow("--md needs a file name, such as search.md.");
    expect(() => parseArgs(["digest", "some/dir", "--html"], {})).toThrow("--html needs a file name, such as digest.html.");
    expect(() => parseArgs(["agents", "--html", "x.html"], {})).toThrow("--html and --md apply only to export, digest, report, search, timeline, weekly, compare-sessions and import.");
    expect(HELP).toContain("vibe-atlas search <query>");
    expect(HELP).toContain("--html <file> or --md <file>");
    expect(HELP).toContain("save the ranked results as one");
    expect(HELP).toContain("the home folder is written ~");
  });

  test("CLI: search --md and --html write the ranked hits; --json still works", () => {
    const outHtml = path.join(tmp, "search-out.html");
    const outMd = path.join(tmp, "search-out.md");
    const note = execFileSync(process.execPath, [CLI, "search", "login", "--folder", REPO, "--html", outHtml], { env: CLI_ENV, encoding: "utf8" });
    expect(note).toContain(`Wrote ${outHtml}`);
    expect(note).toContain("one self-contained HTML file");
    expect(note).toContain("the home folder written ~");
    const html = fs.readFileSync(outHtml, "utf8");
    expect(html).toContain("Search for &quot;login&quot; in ");
    expect(html).toContain("<tr><th>Query</th><td><code>login</code></td></tr>");
    expect(html).toContain("refactor the LOGIN screen");
    expect(html).toContain(CODEX_ID);
    expect(html).toContain("aaaa1111-login");
    expect(html).toContain("Codex");
    expect(html).toContain("Claude Code");
    expect(html).toContain("API_KEY=***");
    expect(html).not.toContain("<script");
    expect(html).not.toMatch(/https?:\/\//i);
    expect(html).not.toContain("sk-live");
    expect(html).not.toContain("supersecret123456");

    const noteMd = execFileSync(process.execPath, [CLI, "search", "login", "--folder", REPO, "--md", outMd], { env: CLI_ENV, encoding: "utf8" });
    expect(noteMd).toContain(`Wrote ${outMd}`);
    expect(noteMd).toContain("as Markdown");
    const md = fs.readFileSync(outMd, "utf8");
    expect(md).toContain('# Search for "login" in ');
    expect(md).toContain("- **Query:** `login`");
    expect(md).toContain("## Hits");
    expect(md).toContain("refactor the LOGIN screen");
    expect(md).toContain(CODEX_ID);
    expect(md).toContain("aaaa1111-login");
    expect(md).not.toContain("sk-live");
    expect(md).not.toContain("supersecret123456");

    // --json keeps printing the ranked hits; it cannot come along with --html or --md.
    const json = JSON.parse(execFileSync(process.execPath, [CLI, "search", "login", "--folder", REPO, "--json", "--limit", "1"], { env: CLI_ENV, encoding: "utf8" }));
    expect(json).toMatchObject({ query: "login", sessions: 3, matched: 2, total: 4 });
    expect(json.hits).toHaveLength(1);
    const bad = spawnSync(process.execPath, [CLI, "search", "login", "--folder", REPO, "--html", path.join(tmp, "bad.html"), "--json"], { env: CLI_ENV, encoding: "utf8" });
    expect(bad.status).not.toBe(0);
    expect(bad.stderr).toContain("--json, --html and --md each write the search results; use one.");
    expect(fs.existsSync(path.join(tmp, "bad.html"))).toBe(false);
  }, 30_000);

  test("CLI: no results writes the message to the --html and --md files", () => {
    const outHtml = path.join(tmp, "search-empty.html");
    const outMd = path.join(tmp, "search-empty.md");
    execFileSync(process.execPath, [CLI, "search", "zzyzx", "--folder", REPO, "--html", outHtml], { env: CLI_ENV, encoding: "utf8" });
    execFileSync(process.execPath, [CLI, "search", "zzyzx", "--folder", REPO, "--md", outMd], { env: CLI_ENV, encoding: "utf8" });
    const html = fs.readFileSync(outHtml, "utf8");
    expect(html).toContain("No prompt, file path or command in 3 sessions recorded for ");
    expect(html).toContain("matched &quot;zzyzx&quot;.</p>");
    expect(html).not.toContain('id="h-hits"');
    const md = fs.readFileSync(outMd, "utf8");
    expect(md).toContain('matched "zzyzx".');
    expect(md).not.toContain("## Hits");
  }, 30_000);

  test.skipIf(process.platform === "win32")("CLI: a <script> in a session's folder, prompt and file path is escaped in the written files", () => {
    const repo = path.join(tmp, "xss-<script>");
    const config = path.join(tmp, "xss-claude");
    const env = { ...process.env, CLAUDE_CONFIG_DIR: config, CODEX_HOME: path.join(tmp, "xss-codex"), HOME: EMPTY_HOME };
    fs.mkdirSync(repo, { recursive: true });
    const folder = path.join(config, "projects", repo.replace(/[^A-Za-z0-9]/g, "-"));
    fs.mkdirSync(folder, { recursive: true });
    const sid = "cccc3333-xss";
    const lines = [
      JSON.stringify({ type: "user", cwd: repo, sessionId: sid, timestamp: "2026-12-22T10:00:00.000Z", message: { role: "user", content: "fix <script>alert(1)</script> login" } }),
      JSON.stringify({ cwd: repo, sessionId: sid, timestamp: "2026-12-22T10:01:00.000Z", type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "t9", name: "Edit", input: { file_path: path.join(repo, "src/<img src=x>/login.ts") } }] } }),
      JSON.stringify({ cwd: repo, sessionId: sid, timestamp: "2026-12-22T10:01:00.000Z", type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t9", content: "ok" }] }, toolUseResult: { structuredPatch: [{ lines: ["+a", "-b"] }] } }),
    ];
    fs.writeFileSync(path.join(folder, `${sid}.jsonl`), lines.join("\n") + "\n");
    const outHtml = path.join(tmp, "xss-search.html");
    const outMd = path.join(tmp, "xss-search.md");
    execFileSync(process.execPath, [CLI, "search", "login", "--folder", repo, "--html", outHtml], { env, encoding: "utf8" });
    execFileSync(process.execPath, [CLI, "search", "login", "--folder", repo, "--md", outMd], { env, encoding: "utf8" });

    const html = fs.readFileSync(outHtml, "utf8");
    expect(html).toContain("xss-&lt;script&gt;");
    expect(html).toContain("fix &lt;script&gt;alert(1)&lt;/script&gt; login");
    expect(html).toContain("src/&lt;img src=x&gt;/login.ts");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).not.toMatch(/https?:\/\//i);

    const md = fs.readFileSync(outMd, "utf8");
    expect(md).toContain("xss-\\<script\\>");
    expect(md).toContain("fix \\<script\\>alert(1)\\</script\\> login");
    expect(md).toContain("src/\\<img src=x\\>/login.ts");
  }, 30_000);
});
