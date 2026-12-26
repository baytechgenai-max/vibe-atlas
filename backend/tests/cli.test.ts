import { describe, expect, test } from "bun:test";
import { HELP, parseArgs, UsageError } from "../src/cli.ts";

const cwd = process.cwd();

describe("parseArgs", () => {
  test("defaults to a stdio server on the working directory", () => {
    const options = parseArgs([], {});
    expect(options).toMatchObject({
      command: "serve", http: false, json: false, port: 3001, root: cwd,
      allowAnyPath: false, companion: true, snapshotInResult: false, help: false, version: false,
    });
    expect(options.companionPort).toBeUndefined();
    expect(options.maxFiles).toBeUndefined();
  });

  test("reads defaults from the environment", () => {
    const options = parseArgs([], {
      PORT: "4100",
      VIBE_ATLAS_ROOT: "/tmp/project",
      VIBE_ATLAS_ALLOW_ANY_PATH: "1",
      VIBE_ATLAS_NO_COMPANION: "1",
      VIBE_ATLAS_SNAPSHOT_IN_RESULT: "1",
    });
    expect(options.port).toBe(4100);
    expect(options.root).toBe("/tmp/project");
    expect(options.allowAnyPath).toBe(true);
    expect(options.companion).toBe(false);
    expect(options.snapshotInResult).toBe(true);
  });

  test("--snapshot-in-result is opt-in", () => {
    expect(parseArgs([], {}).snapshotInResult).toBe(false);
    expect(parseArgs([], { VIBE_ATLAS_SNAPSHOT_IN_RESULT: "0" }).snapshotInResult).toBe(false);
    expect(parseArgs(["--stdio", "--snapshot-in-result"], {}).snapshotInResult).toBe(true);
  });

  test("--no-app-tools is opt-in", () => {
    expect(parseArgs([], {}).noAppTools).toBe(false);
    expect(parseArgs([], { VIBE_ATLAS_NO_APP_TOOLS: "1" }).noAppTools).toBe(true);
    expect(parseArgs(["--stdio", "--no-app-tools"], {}).noAppTools).toBe(true);
  });

  test("parses the scan command and its flags in any order", () => {
    const options = parseArgs(["scan", "some/dir", "--json", "--max-files", "500", "--churn-days", "30"], {});
    expect(options).toMatchObject({ command: "scan", dir: "some/dir", json: true, maxFiles: 500, churnDays: 30 });
  });

  test("parses the open command and the http mode", () => {
    expect(parseArgs(["open", "app"], {})).toMatchObject({ command: "open", dir: "app" });
    expect(parseArgs(["--http", "--port", "0", "--no-companion"], {})).toMatchObject({ http: true, port: 0, companion: false });
  });

  test("--stdio wins over an earlier --http", () => {
    expect(parseArgs(["--http", "--stdio"], {}).http).toBe(false);
  });

  test("help and version short-circuit parsing", () => {
    expect(parseArgs(["--help"], {})).toMatchObject({ help: true, command: "serve" });
    expect(parseArgs(["-h"], {}).help).toBe(true);
    expect(parseArgs(["--version"], {}).version).toBe(true);
    expect(parseArgs(["-v"], {}).version).toBe(true);
    // Help wins over anything after it; an unknown option before it is still an error.
    expect(parseArgs(["--help", "--bogus"], {}).help).toBe(true);
    expect(() => parseArgs(["--bogus", "--help"], {})).toThrow(UsageError);
    // `vibe-atlas help` is the newcomer's first guess; it used to fail with "unknown command help".
    expect(parseArgs(["help"], {}).help).toBe(true);
    expect(parseArgs(["help", "open"], {}).help).toBe(true);
  });

  test("rejects usage errors with a throw", () => {
    const cases: [string[], RegExp][] = [
      [["--bogus"], /unknown option --bogus/],
      [["deploy"], /unknown command deploy/],
      [["scan", "a", "b"], /unexpected argument b/],
      [["--root"], /--root needs a directory/],
      [["--port"], /--port needs a whole number from 0 to 65535/],
      [["--port", "abc"], /--port needs a whole number from 0 to 65535/],
      [["--port", "65536"], /--port needs a whole number from 0 to 65535/],
      [["--companion-port", "70000"], /--companion-port needs a whole number from 0 to 65535/],
      [["--max-files", "-3"], /--max-files needs a non-negative whole number/],
      [["--churn-days", "1.5"], /--churn-days needs a non-negative whole number/],
    ];
    for (const [argv, pattern] of cases) {
      expect(() => parseArgs(argv, {})).toThrow(UsageError);
      expect(() => parseArgs(argv, {})).toThrow(pattern);
    }
  });

  test("live mode: on for open, off for the MCP server and scan, flags and env override", () => {
    expect(parseArgs(["open"], {}).live).toBe(true);
    expect(parseArgs([], {}).live).toBe(false);
    expect(parseArgs(["--http"], {}).live).toBe(false);
    expect(parseArgs(["scan"], {}).live).toBe(false);
    expect(parseArgs(["scan", "--live"], {}).live).toBe(false); // nothing to watch: it exits
    expect(parseArgs(["open", "--no-live"], {}).live).toBe(false);
    expect(parseArgs(["--live"], {}).live).toBe(true);
    expect(parseArgs(["--stdio", "--live", "--no-live"], {}).live).toBe(false); // last flag wins
    expect(parseArgs(["open"], { VIBE_ATLAS_LIVE: "0" }).live).toBe(false);
    expect(parseArgs([], { VIBE_ATLAS_LIVE: "1" }).live).toBe(true);
    expect(parseArgs(["open", "--live"], { VIBE_ATLAS_LIVE: "0" }).live).toBe(true); // a flag beats the env
  });

  test("--http: no browser origin and no token by default", () => {
    const options = parseArgs(["--http"], {});
    expect(options.allowOrigins).toEqual([]);
    expect(options.token).toBeUndefined();
  });

  test("--allow-origin is repeatable, normalized to an exact origin, and deduplicated", () => {
    const options = parseArgs(
      ["--http", "--allow-origin", "http://127.0.0.1:4320/", "--allow-origin", "https://Host.example", "--allow-origin", "http://127.0.0.1:4320"],
      {},
    );
    expect(options.allowOrigins).toEqual(["http://127.0.0.1:4320", "https://host.example"]);
  });

  test("--allow-origin and --token come from the environment when no flag is given", () => {
    const env = { VIBE_ATLAS_ALLOW_ORIGIN: "http://localhost:5173, https://a.example", VIBE_ATLAS_TOKEN: "x".repeat(20) };
    expect(parseArgs(["--http"], env)).toMatchObject({
      allowOrigins: ["http://localhost:5173", "https://a.example"],
      token: "x".repeat(20),
    });
    // A flag replaces the environment's list and token.
    expect(parseArgs(["--http", "--allow-origin", "http://localhost:1", "--token", "y".repeat(16)], env)).toMatchObject({
      allowOrigins: ["http://localhost:1"],
      token: "y".repeat(16),
    });
  });

  test("refuses wildcard, null, non-http and path origins, and short tokens", () => {
    const cases: [string[], RegExp][] = [
      [["--http", "--allow-origin", "*"], /wildcards and null are not allowed/],
      [["--http", "--allow-origin", "null"], /wildcards and null are not allowed/],
      [["--http", "--allow-origin", "file:///tmp"], /only http and https/],
      [["--http", "--allow-origin", "http://a.example/app"], /no path/],
      [["--http", "--allow-origin", "not a url"], /not a URL/],
      [["--http", "--allow-origin"], /--allow-origin needs an origin/],
      [["--http", "--token", "short"], /at least 16 characters/],
      [["--http", "--token"], /--token needs a value/],
    ];
    for (const [argv, pattern] of cases) expect(() => parseArgs(argv, {})).toThrow(pattern);
    expect(() => parseArgs(["--http"], { VIBE_ATLAS_ALLOW_ORIGIN: "*" })).toThrow(/wildcards/);
  });

  test("stdio is unaffected: the flags are refused there and the environment is ignored", () => {
    expect(() => parseArgs(["--allow-origin", "http://localhost:1"], {})).toThrow(/apply only to --http/);
    expect(() => parseArgs(["--stdio", "--token", "z".repeat(16)], {})).toThrow(/apply only to --http/);
    const options = parseArgs([], { VIBE_ATLAS_ALLOW_ORIGIN: "http://localhost:1", VIBE_ATLAS_TOKEN: "z".repeat(16) });
    expect(options.http).toBe(false);
    expect(options.allowOrigins).toEqual([]);
    expect(options.token).toBeUndefined();
  });

  test("the help text documents every flag", () => {
    for (const flag of ["--live", "--no-live", "--root", "--allow-any-path", "--no-companion", "--snapshot-in-result", "--no-app-tools", "--companion-port", "--max-files", "--churn-days", "--help", "--version", "--http", "--stdio", "--allow-origin", "--token", "scan", "open"]) {
      expect(HELP).toContain(flag);
    }
  });
});

describe("recap", () => {
  test("prints a recap of the latest session and exits: no live mode, no map", () => {
    const options = parseArgs(["recap", "some/dir"], {});
    expect(options).toMatchObject({ command: "recap", dir: "some/dir", openMap: false, live: false });
    expect(options.session).toBeUndefined();
  });

  test("--session picks one; --json and --open combine; --open serves the map live", () => {
    const options = parseArgs(["recap", "--session", "2e2b", "--open", "--json"], {});
    expect(options).toMatchObject({ command: "recap", session: "2e2b", openMap: true, json: true, live: true });
    expect(parseArgs(["recap", "--open", "--no-live"], {}).live).toBe(false);
  });

  test("--session needs a value; --session and --open belong to recap", () => {
    expect(() => parseArgs(["recap", "--session"], {})).toThrow(UsageError);
    expect(() => parseArgs(["recap", "--session", "--json"], {})).toThrow(UsageError);
    expect(() => parseArgs(["open", "--open"], {})).toThrow(/only to recap/);
    expect(() => parseArgs(["scan", "--session", "x"], {})).toThrow(/only to recap/);
  });

  test("--git and --since recap from git for any agent; --since implies --git; not with --session", () => {
    expect(parseArgs(["recap", "--git"], {})).toMatchObject({ command: "recap", git: true });
    expect(parseArgs(["recap", "--since", "2h"], {})).toMatchObject({ command: "recap", git: true, since: "2h" });
    expect(() => parseArgs(["recap", "--since"], {})).toThrow(UsageError);
    expect(() => parseArgs(["recap", "--git", "--session", "abcd"], {})).toThrow(/one or the other/);
    expect(() => parseArgs(["scan", "--git"], {})).toThrow(/only to recap/);
    expect(HELP).toContain("--since");
  });

  test("help names the command and its flags", () => {
    for (const word of ["recap", "--session", "--open", "--agent", "Codex"]) expect(HELP).toContain(word);
  });

  test("--agent picks Claude Code, Codex, Cursor, Gemini CLI or OpenCode transcripts; not with --git, only for recap", () => {
    expect(parseArgs(["recap"], {}).agent).toBeUndefined();
    expect(parseArgs(["recap", "--agent", "codex"], {}).agent).toBe("codex");
    expect(parseArgs(["recap", "--agent", "claude"], {}).agent).toBe("claude-code");
    expect(parseArgs(["recap", "--agent", "claude-code"], {}).agent).toBe("claude-code");
    expect(parseArgs(["recap", "--agent", "cursor"], {}).agent).toBe("cursor");
    expect(parseArgs(["recap", "--agent", "opencode"], {}).agent).toBe("opencode");
    expect(() => parseArgs(["recap", "--agent", "windsurf"], {})).toThrow(/claude, codex, open-interpreter, cursor, gemini, opencode, mimocode, copilot, cline, roo, kilo, aider, zed, continue, vscode, goose, qwen, kimi, crush, openhands, codewhale, omp, forge, pi, janus, reasonix, freehand, deepcode, vibe, amazon-q, codebuff, jcode, qoder, qodercn, droid or devin/);
    expect(() => parseArgs(["recap", "--agent"], {})).toThrow(UsageError);
    expect(() => parseArgs(["recap", "--agent", "codex", "--git"], {})).toThrow(/one or the other/);
    expect(() => parseArgs(["open", "--agent", "codex"], {})).toThrow(/only to recap/);
  });
});

describe("search", () => {
  test("takes one query and the filters", () => {
    expect(parseArgs(["search", "auth token"], {})).toMatchObject({ command: "search", query: "auth token", live: false });
    expect(parseArgs(["search", "login", "--folder", ".", "--agent", "codex", "--limit", "5", "--json"], {})).toMatchObject({
      command: "search",
      query: "login",
      folder: ".",
      agent: "codex",
      limit: 5,
      json: true,
    });
  });

  test("needs exactly one query", () => {
    expect(() => parseArgs(["search"], {})).toThrow(/needs a word/);
    expect(() => parseArgs(["search", "  "], {})).toThrow(/needs a word/);
    expect(() => parseArgs(["search", "a", "b"], {})).toThrow(/unexpected argument b/);
    expect(() => parseArgs(["search", "x", "--folder"], {})).toThrow(/--folder needs a directory/);
  });

  test("--folder, --all, --open and --limit are scoped to the commands that use them", () => {
    expect(() => parseArgs(["sessions", ".", "--folder", "."], {})).toThrow(/--folder applies only to search/);
    expect(() => parseArgs(["search", "x", "--all"], {})).toThrow(/--prompts and --all apply only to sessions/);
    expect(() => parseArgs(["search", "x", "--open"], {})).toThrow(/--open applies only to recap and sessions/);
    expect(() => parseArgs(["search", "x", "--limit", "0"], {})).toThrow(UsageError);
    expect(parseArgs(["search", "x", "--limit", "3"], {}).limit).toBe(3);
    expect(() => parseArgs(["open", "x", "--limit", "3"], {})).toThrow(/--limit applies only to sessions, search, files, commands, projects and agent-report/);
  });

  test("help names the command and its flags", () => {
    expect(HELP).toContain("vibe-atlas search <query>");
    expect(HELP).toContain("--folder <dir>");
  });
});
