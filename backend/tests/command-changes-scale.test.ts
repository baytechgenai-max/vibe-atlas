/**
 * Files changed by commands at scale: which command names a file, checked against the plain
 * one-by-one rule, and a ceiling on a long session against a big change.
 *
 * A recap of a 20,000-call session (2,000 shell commands) whose window held a 95,000-file commit
 * (a shallow clone of torvalds/linux) took 126 s, all of it matching each file against each
 * command. Uncommitted deletions had the same shape: every command parsed again for each file.
 * The rules did not change; the commands are now indexed once per session.
 */
import { describe, expect, test } from "bun:test";
import { commandChanges } from "../src/command-changes.ts";
import { commandSnippet, type GitRunner, type ParsedSession, type Recap } from "../src/session-recap.ts";

const START = Date.parse("2026-12-20T00:00:00Z");
const END = START + 6 * 3_600_000;

/** A session that ran these shell commands, for {@link commandChanges}: only the fields it reads. */
function sessionWith(commands: string[]): ParsedSession {
  const touches = commands.map((command, i) => ({ kind: "run", command, at: START + i }));
  return { id: "s", start: START, end: END, firstCall: START, touches } as unknown as ParsedSession;
}

/** git as `commandChanges` asks it: one commit in the window that added `paths`, nothing else. */
function gitWithCommit(paths: string[]): GitRunner {
  return async (args) => {
    if (args[0] === "rev-parse") return "0123abcd\n";
    if (args[0] === "log" && args.includes("--numstat")) return paths.map((p) => `1\t0\t${p}`).join("\n") + "\n";
    if (args[0] === "log" && args.includes("--name-status")) return paths.map((p) => `A\t${p}`).join("\n") + "\n";
    return "";
  };
}

const NO_EDITS = { edited: [] } as unknown as Recap;

/** The rule as it was written before the index: each command in turn, path first, then the name. */
function namedByOneByOne(rel: string, commands: string[]): string | undefined {
  const base = rel.split("/").pop()!;
  for (const command of commands) {
    let index = command.indexOf(rel);
    if (index < 0 && base.length >= 4) {
      const re = new RegExp(`(^|[\\s/'"=:])${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[\\s'";&|)])`);
      const m = re.exec(command);
      if (m) index = m.index + m[1]!.length;
    }
    if (index >= 0) return commandSnippet(command, index, 60);
  }
  return undefined;
}

async function namedIn(paths: string[], commands: string[]): Promise<Record<string, string | undefined>> {
  const changes = await commandChanges(NO_EDITS, sessionWith(commands), "/work/repo", gitWithCommit(paths), { ignoreCase: false });
  return Object.fromEntries(changes.files.map((f) => [f.path, f.byRule === "named" ? f.by : undefined]));
}

describe("which command names a changed file", () => {
  test("the same answers as going through the commands one by one, on the cases that matter", async () => {
    const cases: Array<[string, string[]]> = [
      ["README.md", ["cat xREADME.md"]], // a top-level path anywhere in a command
      ["src/foo.ts", ["vim src/foo.ts.bak"]], // a path inside a longer word
      ["a/b/config.yaml", ["ls", "sed -i s/x/y/ config.yaml"]], // the name alone
      ["a/b/notes.md", ["echo x > 'notes.md'"]],
      ["a/b/c:d.txt", ["cat c:d.txt"]], // a name holding an edge character
      ["a/b/my file.txt", ['cat "my file.txt"']],
      ["lib/x.c", ["make x.c"]], // a name under 4 characters counts only as a path
      ["lib/y.c", ["cc -c lib/y.c"]],
      ["deep/name.ts", ["echo foo/name.ts.orig"]], // neither the path nor the name between edges
      ["deep/other.ts", ["echo other.tsx; rm other.ts && ls"]],
      ["k/main.go", ["go build ./...", "gofmt -w k/main.go", "vet main.go"]], // the first one wins
    ];
    const paths = cases.map(([p]) => p);
    const commands = cases.flatMap(([, c]) => c);
    const got = await namedIn(paths, commands);
    for (const p of paths) expect([p, got[p]]).toEqual([p, namedByOneByOne(p, commands)]);
    expect(got["README.md"]).toBe("cat xREADME.md");
    expect(got["deep/name.ts"]).toBeUndefined();
    expect(got["lib/x.c"]).toBeUndefined();
  });

  test("the same answers on random paths and commands built from edge characters", async () => {
    let seed = 7;
    const rand = (n: number) => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 16) % n;
    const pick = (chars: string, len: number) => Array.from({ length: len }, () => chars[rand(chars.length)]).join("");
    const nameChars = "abc.:=x-";
    const paths = new Set<string>();
    while (paths.size < 400) {
      const depth = rand(3);
      const parts = Array.from({ length: depth }, () => pick("ab", 1 + rand(2)));
      paths.add([...parts, pick(nameChars, 1 + rand(6))].join("/"));
    }
    const commands = Array.from({ length: 300 }, () => pick("abc.:=x- /'\";&|)", 4 + rand(24)));
    const list = [...paths].filter((p) => !p.startsWith(".git/"));
    const got = await namedIn(list, commands);
    let named = 0;
    for (const p of list) {
      const want = namedByOneByOne(p, commands);
      if (want) named++;
      expect([p, got[p]]).toEqual([p, want]);
    }
    // The random cases exercise both answers.
    expect(named).toBeGreaterThan(20);
    expect(list.length - named).toBeGreaterThan(20);
  });

  test("a long session against a big change stays quick (2,000 commands, 50,000 files)", async () => {
    const paths = Array.from({ length: 50_000 }, (_, i) => `drivers/part${i % 400}/sub${i % 37}/file_${i}.c`);
    const commands = Array.from({ length: 2_000 }, (_, i) =>
      i % 20 === 0 ? "npm test" : `grep -rn printk drivers/part${i % 400} | head; cat drivers/part${i % 400}/sub3/file_${i * 25}.c`,
    );
    const started = performance.now();
    const changes = await commandChanges(NO_EDITS, sessionWith(commands), "/work/repo", gitWithCommit(paths), { ignoreCase: false });
    const elapsed = performance.now() - started;
    expect(changes.files.length).toBe(50_000);
    // Each `cat` names one file; the file names in grep's folders are not words of a command.
    expect(changes.files.filter((f) => f.byRule === "named").length).toBe(1_900);
    // One by one this was 100 million command and file pairs: 21.6 s under bun on an M-series Mac
    // at load ~100, this test failing; indexed, the whole file takes 0.45 s there. The ceiling
    // leaves room for a slow, loaded CI runner.
    expect(elapsed).toBeLessThan(8_000);
  }, 60_000);

  test("many uncommitted deletions against a long session stay quick (2,000 commands, 20,000 files)", async () => {
    const gone = Array.from({ length: 20_000 }, (_, i) => `drivers/part${i % 400}/file_${i}.c`);
    const commands = Array.from({ length: 2_000 }, (_, i) =>
      i === 1_500 ? "make clean && rm -rf drivers/part7/ && ls" : `grep -rn printk drivers/part${i % 400} | wc -l; git status`,
    );
    const run: GitRunner = async (args) => {
      if (args[0] === "rev-parse") return "0123abcd\n";
      if (args[0] === "diff" && args.includes("--name-status")) return gone.map((p) => `D\t${p}`).join("\n") + "\n";
      if (args[0] === "diff" && args.includes("--numstat")) return gone.map((p) => `0\t3\t${p}`).join("\n") + "\n";
      return "";
    };
    const started = performance.now();
    const changes = await commandChanges(NO_EDITS, sessionWith(commands), "/work/repo", run, { ignoreCase: false, mtime: async () => START + 1 });
    const elapsed = performance.now() - started;
    // The 50 files of the removed folder are the session's; the rest may predate it.
    expect(changes.files.length).toBe(50);
    expect(changes.files.every((f) => f.deleted && f.by === "make clean && rm -rf drivers/part7/ && ls")).toBe(true);
    expect(changes.unsure?.length).toBe(19_950);
    // Parsing every command again for each deleted file took 28.5 s here (bun, M-series Mac at
    // load ~100), this test failing; the removals are now parsed once.
    expect(elapsed).toBeLessThan(8_000);
  }, 60_000);
});
