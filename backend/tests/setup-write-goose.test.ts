/**
 * `vibe-atlas setup --write goose` / `--remove goose`: Goose's `config.yaml`, edited as text. Every file here lives
 * in a temporary folder named by GOOSE_PATH_ROOT; no real Goose config is read or written and Goose is never
 * started. The YAML samples are written the way Goose writes (serde_yaml: sequences at the key's indent, `envs: {}`)
 * and the way its docs show (flow lists), from tag v1.64.0 of github.com/block/goose.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs, UsageError } from "../src/cli.ts";
import { gooseEntryLines, gooseShownFile, setupText, type SetupInput } from "../src/setup.ts";
import { configFile, entryFor, gooseConfigDir, runSetupWrite, target, type ClaudeCli } from "../src/setup-write.ts";
import { planGooseConfig, removeGooseConfig, YamlError } from "../src/setup-yaml.ts";
import { removeTempDir } from "./support/tmp.ts";

const posix: SetupInput = {
  script: "/home/ana/code/vibe atlas/backend/dist/index.js",
  node: "node",
  nodeAbsolute: "/home/ana/.nvm/versions/node/v20.19.4/bin/node",
  project: "/home/ana/work/shop",
  platform: "linux",
};
const win: SetupInput = {
  script: "C:\\Users\\Ana Li\\vibe-atlas\\backend\\dist\\index.js",
  node: "node",
  nodeAbsolute: "C:\\Program Files\\nodejs\\node.exe",
  project: "C:\\work\\shop",
  platform: "win32",
};
const SERVER = { command: posix.nodeAbsolute, args: [posix.script, "--stdio", "--live"] };

/** What Goose writes for a config with a provider and its default extension. */
const GOOSE_FILE = `GOOSE_PROVIDER: anthropic
GOOSE_MODEL: claude-sonnet-4
GOOSE_MODE: auto
extensions:
  developer:
    bundled: true
    enabled: true
    name: developer
    timeout: 300
    type: builtin
  filesystem:
    enabled: false
    type: stdio
    name: filesystem
    description: ''
    cmd: npx
    args:
    - -y
    - '@modelcontextprotocol/server-filesystem'
    - /tmp
    envs: {}
    env_keys: []
    timeout: 300
    bundled: null
GOOSE_CLI_MIN_PRIORITY: 0.2
`;

/** The same, by hand: comments, flow lists, quotes, CRLF-free. */
const HAND_FILE = `# my goose settings
GOOSE_PROVIDER: "openai"   # not the default
extensions:
  # the built-in one
  developer: {type: builtin, name: developer, enabled: true}

  notes:
    type: stdio
    name: notes
    enabled: true
    cmd: uvx
    args: ["notes-mcp", "--port", "9"]   # keep
    envs:
      TOKEN: "x # y"
    timeout: 120
# trailing comment
GOOSE_MODE: smart_approve
`;

describe("setup --write goose: parsing and where the file is", () => {
  test("--write goose and --remove goose; --global and --editor are for other agents", () => {
    expect(parseArgs(["setup", "--write", "goose"], {})).toMatchObject({ command: "setup", setupWrite: { action: "write", agent: "goose" } });
    expect(parseArgs(["setup", "--remove", "goose", "--yes"], {})).toMatchObject({ yes: true, setupWrite: { action: "remove", agent: "goose" } });
    expect(() => parseArgs(["setup", "--write", "goose", "--global"], {})).toThrow(UsageError);
    expect(() => parseArgs(["setup", "--write", "goose", "--editor", "code"], {})).toThrow(UsageError);
    expect(() => parseArgs(["setup", "--write", "gooze"], {})).toThrow(/goose, qwen, kimi, crush, openhands, codewhale, omp, forge, pi, janus, reasonix, freehand, deepcode, vibe, amazon-q, codebuff, jcode, qoder, qodercn, droid, devin, claude-desktop, vscode or aider/);
  });

  test("config.yaml in ~/.config/goose (macOS and Linux, $XDG_CONFIG_HOME first), %APPDATA%\\Block\\goose\\config, or under an absolute GOOSE_PATH_ROOT", () => {
    const home = "/home/ana";
    const options = { home, env: {} as Record<string, string | undefined> };
    expect(configFile("goose", posix, options)).toBe("/home/ana/.config/goose/config.yaml");
    expect(configFile("goose", { ...posix, platform: "darwin" }, { home: "/Users/ana", env: {} })).toBe("/Users/ana/.config/goose/config.yaml");
    expect(configFile("goose", posix, { home, env: { XDG_CONFIG_HOME: "/srv/xdg" } })).toBe("/srv/xdg/goose/config.yaml");
    expect(configFile("goose", posix, { home, env: { XDG_CONFIG_HOME: "rel" } })).toBe("/home/ana/.config/goose/config.yaml");
    expect(configFile("goose", posix, { home, env: { GOOSE_PATH_ROOT: "/srv/goose", XDG_CONFIG_HOME: "/srv/xdg" } })).toBe("/srv/goose/config/config.yaml");
    expect(configFile("goose", posix, { home, env: { GOOSE_PATH_ROOT: "rel" } })).toBe("/home/ana/.config/goose/config.yaml");
    expect(configFile("goose", win, { home: "C:\\Users\\Ana Li", env: { APPDATA: "D:\\Roaming" } })).toBe("D:\\Roaming\\Block\\goose\\config\\config.yaml");
    expect(configFile("goose", win, { home: "C:\\Users\\Ana Li", env: {} })).toBe("C:\\Users\\Ana Li\\AppData\\Roaming\\Block\\goose\\config\\config.yaml");
    // One file for every project: --global changes nothing.
    expect(configFile("goose", posix, { ...options, global: true })).toBe("/home/ana/.config/goose/config.yaml");
    expect(gooseConfigDir(path.posix, "linux", home, {})).toBe("/home/ana/.config/goose");
  });

  test("the entry: absolute Node, no --root (Goose starts the server in the session's folder), a PATH through npx", () => {
    expect(entryFor("goose", posix)).toEqual(SERVER);
    const bin = "/home/ana/.nvm/versions/node/v20.19.4/bin";
    const spec = "github:baytechgenai-max/vibe-atlas#0123456789ab";
    const viaNpx: SetupInput = { ...posix, platform: "darwin", npx: { spec, commit: "0123456789ab", npx: "npx", npxAbsolute: `${bin}/npx` } };
    expect(entryFor("goose", viaNpx)).toEqual({ command: `${bin}/npx`, args: ["-y", spec, "--stdio", "--live"], env: { PATH: `${bin}:/usr/local/bin:/usr/bin:/bin` } });
    expect(entryFor("goose", { ...win, npx: { spec, commit: "0123456789ab", npx: "npx", npxAbsolute: "npx" } })).toEqual({ command: "cmd", args: ["/c", "npx", "-y", spec, "--stdio", "--live"] });
    expect(target("goose", posix, { home: "/home/ana", env: {} })).toMatchObject({ format: "goose-yaml", key: "extensions" });
  });

  test("setup prints the YAML, where it goes, and that only Goose Desktop draws the map", () => {
    const text = setupText({ ...posix, npx: undefined });
    expect(text).toContain(`under "extensions:" in ~/.config/goose/config.yaml`);
    expect(text).toContain(`\n  vibe-atlas:\n    name: vibe-atlas\n    type: stdio\n    enabled: true\n`);
    expect(text).toContain(`cmd: "${posix.nodeAbsolute}"`);
    expect(text).toContain("Goose Desktop draws the map");
    expect(text).toContain("recap --agent goose");
    expect(gooseShownFile("win32")).toBe("%APPDATA%\\Block\\goose\\config\\config.yaml");
    expect(gooseEntryLines({ command: "node", args: ["a b", "--x"], env: { PATH: "/p" } })).toContain(`  envs: {"PATH": "/p"}`);
  });
});

describe("the YAML edit", () => {
  test("a Goose-written file: the entry goes in the extensions block; everything else keeps its bytes; remove gives the file back", () => {
    const added = planGooseConfig(GOOSE_FILE, SERVER);
    expect(added.status).toBe("add");
    expect(added.text).toContain(`    envs: {}\n    env_keys: []\n    timeout: 300\n    bundled: null\n  vibe-atlas:\n    name: vibe-atlas\n    type: stdio\n    enabled: true\n`);
    expect(added.text).toContain(`    cmd: ${JSON.stringify(SERVER.command)}\n    args: ${JSON.stringify(SERVER.args).replace(/","/g, '", "')}\n    timeout: 300\nGOOSE_CLI_MIN_PRIORITY: 0.2\n`);
    expect(added.text.startsWith(GOOSE_FILE.slice(0, GOOSE_FILE.indexOf("GOOSE_CLI_MIN_PRIORITY")))).toBe(true);
    expect(planGooseConfig(added.text, SERVER).status).toBe("same");
    const removed = removeGooseConfig(added.text);
    expect(removed.status).toBe("remove");
    expect(removed.text).toBe(GOOSE_FILE);
    expect(removeGooseConfig(GOOSE_FILE).status).toBe("absent");
  });

  test("a hand-written file: comments, flow-style entries, quotes and blank lines stay", () => {
    const added = planGooseConfig(HAND_FILE, { ...SERVER, env: { PATH: "/x:/y" } });
    expect(added.status).toBe("add");
    for (const kept of ["# my goose settings", `GOOSE_PROVIDER: "openai"   # not the default`, "  # the built-in one", "  developer: {type: builtin, name: developer, enabled: true}\n\n  notes:", `    args: ["notes-mcp", "--port", "9"]   # keep`, `      TOKEN: "x # y"`, "# trailing comment\nGOOSE_MODE: smart_approve\n"]) {
      expect(added.text).toContain(kept);
    }
    expect(added.text).toContain(`    envs: {"PATH": "/x:/y"}\n`);
    expect(removeGooseConfig(added.text).text).toBe(HAND_FILE);
  });

  test("a moved clone updates the entry; the user's enabled, timeout and description stay", () => {
    const edited = planGooseConfig(GOOSE_FILE, SERVER).text.replace("    enabled: true\n    description", "    enabled: false\n    description").replace(/description: ".*"/, "description: 'mine'").replace("    timeout: 300\nGOOSE_CLI", "    timeout: 45\n    display_name: Atlas\nGOOSE_CLI");
    expect(planGooseConfig(edited, SERVER).status).toBe("same");
    const moved = planGooseConfig(edited, { command: "node", args: ["/moved/index.js", "--stdio", "--live"] });
    expect(moved.status).toBe("update");
    expect(moved.text).toContain(`    cmd: "node"\n`);
    expect(moved.text).toContain(`    enabled: false\n    description: 'mine'\n`);
    expect(moved.text).toContain(`    timeout: 45\n    display_name: Atlas\nGOOSE_CLI_MIN_PRIORITY`);
    expect(moved.text).not.toContain(posix.script);
    // The rest of the file is as it was.
    expect(moved.text.slice(0, moved.text.indexOf("  vibe-atlas:"))).toBe(GOOSE_FILE.slice(0, GOOSE_FILE.indexOf("GOOSE_CLI")));
  });

  test("an old entry in another shape (block list, env alias, a missing enabled) is compared by meaning", () => {
    const same = `extensions:\n  vibe-atlas:\n    enabled: true\n    type: stdio\n    name: vibe-atlas\n    cmd: ${SERVER.command}\n    args:\n    - ${SERVER.args[0]}\n    - --stdio\n    - --live\n    env: {}\n    env_keys: []\n    timeout: 300\n    bundled: null\n`;
    expect(planGooseConfig(same, SERVER).status).toBe("same");
    // Goose skips an entry with no `enabled`: it is updated.
    const noEnabled = same.replace("    enabled: true\n", "");
    expect(planGooseConfig(noEnabled, SERVER).status).toBe("update");
    // A cwd of the user's is not ours to keep: replaced, and the diff shows it.
    expect(planGooseConfig(`${same}    cwd: /elsewhere\n`, SERVER).text).not.toContain("cwd");
    expect(planGooseConfig(same.replace("cmd: ", "cmd: x"), SERVER).status).toBe("update");
  });

  test("extensions as {}, null or empty, a missing key, an empty file, and no final newline", () => {
    for (const [before, tail] of [["extensions: {}\nfoo: 1\n", "foo: 1\n"], ["extensions:\n", ""], ["extensions: # none\n# c\nx: 1", "# c\nx: 1"], ["foo: 1", ""], ["", ""], ["foo: 1\nextensions:\n  a:\n    enabled: true", ""]] as const) {
      const added = planGooseConfig(before, SERVER);
      expect(added.status).toBe("add");
      expect(added.text).toContain("vibe-atlas:");
      expect(added.text.endsWith(tail)).toBe(true);
      const removed = removeGooseConfig(added.text);
      expect(removed.status).toBe("remove");
      expect(planGooseConfig(removed.text, SERVER).text.trimEnd()).toBe(added.text.trimEnd());
    }
    // The only entry out: Goose's own `extensions: {}`.
    expect(removeGooseConfig(planGooseConfig("extensions: {}\nfoo: 1\n", SERVER).text).text).toBe("extensions: {}\nfoo: 1\n");
  });

  test("CRLF files keep their line ends; a BOM stays", () => {
    const crlf = GOOSE_FILE.replace(/\n/g, "\r\n");
    const added = planGooseConfig(crlf, SERVER);
    expect(added.text.replace(/\r\n/g, "")).not.toContain("\n");
    expect(removeGooseConfig(added.text).text).toBe(crlf);
    const bom = `\uFEFF${GOOSE_FILE}`;
    expect(planGooseConfig(bom, SERVER).text.startsWith("\uFEFFGOOSE_PROVIDER")).toBe(true);
    expect(removeGooseConfig(planGooseConfig(bom, SERVER).text).text).toBe(bom);
  });

  test("entries at another indent, and other entries named like ours, are left alone", () => {
    const four = `extensions:\n    developer:\n        enabled: true\n        type: builtin\n        name: developer\n    "vibe-atlas-old":\n        enabled: true\n`;
    const added = planGooseConfig(four, SERVER);
    expect(added.text).toContain(`    vibe-atlas:\n      name: vibe-atlas\n`);
    expect(removeGooseConfig(added.text).text).toBe(four);
    const quoted = planGooseConfig(`extensions:\n  "vibe-atlas":\n    enabled: true\n    type: stdio\n    cmd: old\n    args: []\n`, SERVER);
    expect(quoted.status).toBe("update");
    expect(quoted.text.match(/vibe-atlas:/g)).toHaveLength(1);
  });

  test("what it does not edit it refuses, with the line, and writes nothing", () => {
    const cases: [string, RegExp][] = [
      ["extensions:\n\tfoo: 1\n", /tab/],
      ["---\na: 1\n---\nb: 2\n", /several YAML documents/],
      ["a: 1\n...\n", /end marker/],
      ["%YAML 1.2\n---\na: 1\n", /directive/],
      ["{a: 1}\n", /not a plain "key: value"/],
      ["- a\n- b\n", /not a plain "key: value"/],
      ["  a: 1\n", /starts the file indented/],
      ["extensions: {}\nextensions: {}\n", /twice/],
      ["extensions: [a]\n", /not as a block of entries/],
      ["extensions: *x\n", /not as a block/],
      ["extensions: {a: 1}\n", /not as a block of entries/],
      ["extensions:\n  vibe-atlas: {type: stdio}\n", /inline/],
      ["extensions:\n  vibe-atlas:\n    type: stdio\n    args: |\n      x\n", /block scalar/],
      ["extensions:\n  vibe-atlas: &a\n    type: stdio\n", /inline|anchor/],
      ["extensions:\n  vibe-atlas:\n    cmd: *a\n", /anchor, alias or tag/],
      ["extensions:\n  vibe-atlas:\n    cmd: node\n    args: [a,\n      b]\n", /several lines|does not end/],
      ["extensions:\n  vibe-atlas:\n    cmd: node\n  vibe-atlas:\n    cmd: x\n", /twice/],
      ["extensions:\n  a:\n    x: 1\n b: 2\n", /indented less/],
      ["extensions:\n  a:\n    x: 1\n  - b\n", /not an "entry:" line/],
    ];
    for (const [text, why] of cases) {
      expect(() => planGooseConfig(text, SERVER), text).toThrow(YamlError);
      expect(() => planGooseConfig(text, SERVER), text).toThrow(why);
      expect(() => removeGooseConfig(text), text).toThrow(YamlError);
    }
    // The only thing a missing file is: not there.
    expect(() => planGooseConfig(null, SERVER)).toThrow(/does not exist/);
    expect(removeGooseConfig(null)).toEqual({ status: "absent", text: "" });
  });
});

describe("setup --write goose: in a temporary folder", () => {
  let home = "";
  let project = "";
  let root = "";
  let output = "";
  beforeEach(() => {
    home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-goose-home-")));
    project = path.join(home, "work", "shop");
    root = path.join(home, "goose-root");
    fs.mkdirSync(project, { recursive: true });
    output = "";
  });
  afterEach(() => removeTempDir(home));

  const noClaude: ClaudeCli = { find: () => null, run: () => ({ status: 1, stdout: "", stderr: "not expected" }) };
  const file = () => path.join(root, "config", "config.yaml");
  const backups = () => fs.readdirSync(path.dirname(file())).filter((f) => f.startsWith("config.yaml.vibe-atlas-"));
  const run = (extra: Partial<Parameters<typeof runSetupWrite>[0]> = {}) =>
    runSetupWrite({
      action: "write",
      agent: "goose",
      yes: true,
      global: false,
      input: { ...posix, platform: process.platform, project },
      home,
      env: { GOOSE_PATH_ROOT: root },
      confirm: null,
      out: (text) => (output += text),
      claude: noClaude,
      now: () => new Date(2026, 11, 22, 2, 3, 4),
      ...extra,
    });
  const seed = (text: string, mode = 0o600) => {
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    fs.writeFileSync(file(), text, { mode });
  };

  test("no config.yaml: nothing is created, and it says why", async () => {
    expect(await run()).toBe(1);
    expect(output).toContain("does not exist");
    expect(output).toContain("goose configure");
    expect(fs.existsSync(path.dirname(file()))).toBe(false);
    output = "";
    expect(await run({ action: "remove" })).toBe(0);
    expect(output).toContain("does not exist");
  });

  test("an existing file: the diff, a backup, the entry added, re-run says nothing to change, moved clone updates, remove gives the file back", async () => {
    seed(GOOSE_FILE);
    expect(await run()).toBe(0);
    expect(output).toContain(`+++ ${file()}`);
    expect(output).toContain("+  vibe-atlas:");
    expect(backups()).toEqual(["config.yaml.vibe-atlas-20261222-020304.bak"]);
    expect(fs.readFileSync(path.join(path.dirname(file()), backups()[0]!), "utf8")).toBe(GOOSE_FILE);
    const written = fs.readFileSync(file(), "utf8");
    expect(written).toContain("GOOSE_PROVIDER: anthropic");
    if (process.platform !== "win32") expect(fs.statSync(file()).mode & 0o777).toBe(0o600);
    output = "";
    expect(await run()).toBe(0);
    expect(output).toContain("nothing to change");
    expect(fs.readFileSync(file(), "utf8")).toBe(written);
    output = "";
    expect(await run({ input: { ...posix, platform: process.platform, project, script: "/home/ana/moved/backend/dist/index.js" }, now: () => new Date(2026, 11, 22, 3, 0, 0) })).toBe(0);
    expect(fs.readFileSync(file(), "utf8")).toContain("/home/ana/moved/backend/dist/index.js");
    expect(backups()).toHaveLength(2);
    output = "";
    expect(await run({ action: "remove", now: () => new Date(2026, 11, 22, 4, 0, 0) })).toBe(0);
    expect(fs.readFileSync(file(), "utf8")).toBe(GOOSE_FILE);
    expect(output).toContain("Removed Vibe Atlas");
    output = "";
    expect(await run({ action: "remove" })).toBe(0);
    expect(output).toContain("nothing to remove");
  });

  test("the reply: a new session, how to check, Desktop draws the map and the CLI does not, recap", async () => {
    seed(GOOSE_FILE);
    expect(await run()).toBe(0);
    expect(output).toContain("start a new session");
    expect(output).toContain("goose info -v");
    expect(output).toContain("Goose Desktop renders MCP Apps");
    expect(output).toContain("the Goose CLI is a terminal and does not");
    expect(output).toContain("vibe-atlas recap --agent goose");
    expect(output).toContain("folder of the session");
    // Nothing else was written.
    expect(fs.readdirSync(root)).toEqual(["config"]);
  });

  test("a file it does not edit is refused and left alone; without --yes nothing is written unless a terminal says yes", async () => {
    const odd = `extensions: {a: {type: builtin, enabled: true}}\n`;
    seed(odd);
    expect(await run()).toBe(1);
    expect(output).toContain("not as a block of entries");
    expect(output).toContain("Nothing changed");
    expect(fs.readFileSync(file(), "utf8")).toBe(odd);
    expect(backups()).toEqual([]);
    expect(await run({ action: "remove" })).toBe(1);
    seed(GOOSE_FILE);
    output = "";
    expect(await run({ yes: false })).toBe(1);
    expect(output).toContain("Nothing written");
    expect(fs.readFileSync(file(), "utf8")).toBe(GOOSE_FILE);
    const asked: string[] = [];
    expect(await run({ yes: false, confirm: async (q) => (asked.push(q), false) })).toBe(0);
    expect(asked).toEqual([`Write this change to ${file()}? [y/N] `]);
    expect(fs.readFileSync(file(), "utf8")).toBe(GOOSE_FILE);
    expect(await run({ yes: false, confirm: async () => true })).toBe(0);
    expect(fs.readFileSync(file(), "utf8")).toContain("vibe-atlas:");
  });
});
