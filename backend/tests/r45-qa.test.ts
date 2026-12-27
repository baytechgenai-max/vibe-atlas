/**
 * Round 45 QA regressions.
 *
 * 1. `listSessions` numbers each row by its position in the folder's sessions (what `recap <n>`
 *    takes): a transcript that cannot be read is skipped and leaves a gap, so the numbers shown
 *    by `sessions` and the ones `recap <n>` / `compare <n> <m>` pick agree even when the newest
 *    (or any) transcript is unreadable.
 * 2. The MCP tools resolve a relative `path` against the workspace root, as their description
 *    says — not against the server process's working directory, which an MCP host may have
 *    started somewhere else: sessions of a same-named folder there must not be counted.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pickSession } from "../src/session-recap.ts";
import { listSessions, sessionsText } from "../src/session-list.ts";
import { sessionRoots } from "../src/server.ts";

const SRC = path.join(import.meta.dir, "..", "src", "index.ts");
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-r45-qa-")));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

/** A copy of the environment with every agent override removed and HOME/XDG on `home`. */
function isolatedEnv(home: string): Record<string, string> {
  const env: Record<string, string | undefined> = { ...process.env };
  const overrides =
    /^(VIBE_ATLAS_|CLAUDE_CONFIG_DIR$|CODEX_HOME$|INTERPRETER_HOME$|GEMINI_CLI_HOME$|QWEN_HOME$|QWEN_RUNTIME_DIR$|KIMI_SHARE_DIR$|CRUSH_|OPENHANDS_|OH_|PI_|JANUS_|OMP_PROFILE$|REASONIX_|FREEHAND_HOME$|CODEWHALE_HOME$|JCODE_HOME$|QODER_|QODERCN_|FACTORY_|DEVIN_SESSIONS_DIR$|CLINE_|COPILOT_HOME$|CONTINUE_GLOBAL_DIR$|GOOSE_PATH_ROOT$|FORGE_CONFIG$|FREEBUFF_CONFIG_DIR$|OPENCODE_CONFIG_DIR$|MIMOCODE_HOME$|KILO_CONFIG_DIR$|AIDER_CHAT_HISTORY_FILE$|VSCODE_PORTABLE$|FLATPAK_XDG_)/;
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
    XDG_CACHE_HOME: path.join(home, ".cache"),
    XDG_DATA_HOME: path.join(home, ".local", "share"),
    XDG_STATE_HOME: path.join(home, ".local", "state"),
  };
}

describe("r45 QA: a skipped unreadable session leaves a gap in the row numbers", () => {
  const root = path.join(tmp, "repo");
  fs.mkdirSync(root, { recursive: true });
  const good = (id: string, ts: string) =>
    JSON.stringify({ type: "user", cwd: root, sessionId: id, timestamp: ts, message: { role: "user", content: "Fix the login page" } });
  const midFile = path.join(tmp, "mid.jsonl");
  const oldFile = path.join(tmp, "old.jsonl");
  fs.writeFileSync(midFile, `${good("mid", "2026-12-26T10:00:00Z")}\n`);
  fs.writeFileSync(oldFile, `${good("old", "2026-12-25T10:00:00Z")}\n`);

  test("listSessions keeps each readable row's position and pickSession takes the same number", async () => {
    const sessions = [
      { id: "gone", file: path.join(tmp, "removed.jsonl"), modified: 3000, agent: "claude-code" as const },
      { id: "mid", file: midFile, modified: 2000, agent: "claude-code" as const },
      { id: "old", file: oldFile, modified: 1000, agent: "claude-code" as const },
    ];
    const list = await listSessions([root], { sessions, limit: 10 });
    expect(list.rows.map((r) => [r.index, r.id])).toEqual([[2, "mid"], [3, "old"]]);
    expect(list.unreadable).toBe(1);
    expect(list.total).toBe(2);
    expect(sessionsText(list)).toContain("1 session could not be read and was skipped.");
    expect(sessionsText(list)).toContain("\n  2  ");
    // The number the list shows is the one `recap <n>` (pickSession) resolves to.
    expect((await pickSession(sessions, "2", root)).id).toBe("mid");
    expect((await pickSession(sessions, "3", root)).id).toBe("old");
  });

  test("a limit counts the picked positions, not just the readable ones", async () => {
    const sessions = [
      { id: "gone", file: path.join(tmp, "removed.jsonl"), modified: 3000, agent: "claude-code" as const },
      { id: "mid", file: midFile, modified: 2000, agent: "claude-code" as const },
      { id: "old", file: oldFile, modified: 1000, agent: "claude-code" as const },
    ];
    const limited = await listSessions([root], { sessions, limit: 2 });
    expect(limited.rows.map((r) => [r.index, r.id])).toEqual([[2, "mid"]]);
    expect(limited.unreadable).toBe(1);
  });
});

describe("r45 QA: MCP session tools resolve a relative path against the workspace root", () => {
  test("sessionRoots resolves the given path against the base and keeps the real path", () => {
    // Built with path.join so the same test holds on Windows (drive letters, backslashes).
    const base = path.join(tmp, "ws");
    const real = path.join(tmp, "real", "ws");
    expect(sessionRoots(base, "sub", path.join(real, "sub"))).toEqual([path.join(base, "sub"), path.join(real, "sub")]);
    expect(sessionRoots(base, "./sub", path.join(base, "sub"))).toEqual([path.join(base, "sub")]);
    expect(sessionRoots(base, ".", real)).toEqual([base, real]);
    expect(sessionRoots(base, undefined, real)).toEqual([base, real]);
    const abs = path.join(tmp, "abs", "x");
    const realX = path.join(tmp, "real", "x");
    expect(sessionRoots(base, abs, realX)).toEqual([abs, realX]);
  });

  test("session_digest with path 'sub' does not read a same-named folder under the server's cwd", async () => {
    const home = path.join(tmp, "home");
    const a = path.join(tmp, "a");
    const b = path.join(tmp, "b");
    fs.mkdirSync(path.join(a, "sub"), { recursive: true });
    fs.mkdirSync(path.join(b, "sub"), { recursive: true });
    const pad2 = (n: number) => String(n).padStart(2, "0");
    const now = new Date();
    const iso = now.toISOString();
    const writeCodex = (id: string, cwd: string): void => {
      const dir = path.join(home, ".codex", "sessions", String(now.getFullYear()), pad2(now.getMonth() + 1), pad2(now.getDate()));
      fs.mkdirSync(dir, { recursive: true });
      const lines = [
        JSON.stringify({ timestamp: iso, type: "session_meta", payload: { id, session_id: id, cwd, timestamp: iso } }),
        JSON.stringify({ timestamp: iso, type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Fix the thing" }] } }),
      ];
      fs.writeFileSync(path.join(dir, `rollout-${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}T10-00-00-${id}.jsonl`), `${lines.join("\n")}\n`);
    };
    writeCodex("11111111-1111-4111-8111-111111111111", path.join(a, "sub"));
    writeCodex("22222222-2222-4222-8222-222222222222", path.join(b, "sub"));

    // The server's workspace root is A; the host starts it in B.
    const client = new Client({ name: "r45-qa", version: "0.0.0" });
    await client.connect(
      new StdioClientTransport({ command: process.execPath, args: [SRC, "--stdio", "--root", a, "--no-companion"], cwd: b, env: isolatedEnv(home), stderr: "ignore" }),
    );
    try {
      for (const p of ["sub", "./sub"]) {
        const result = (await client.callTool({ name: "session_digest", arguments: { path: p, days: 7 } })) as { content?: { text?: string }[]; isError?: boolean };
        const text = (result.content ?? []).map((c) => c.text ?? "").join("\n");
        expect(result.isError).toBeUndefined();
        expect(text).toContain("Activity digest in sub in the last 7 days: 1 session over 1 day by 1 agent.");
        expect(text).not.toContain("2 sessions");
      }
      // The workspace root itself (no path) still sees only A's sessions.
      const rootCall = (await client.callTool({ name: "session_digest", arguments: { days: 7 } })) as { content?: { text?: string }[] };
      expect((rootCall.content ?? []).map((c) => c.text ?? "").join("\n")).toContain("1 session over 1 day by 1 agent.");
    } finally {
      await client.close();
    }
  }, 30_000); // one process spawn
});
