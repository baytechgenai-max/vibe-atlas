/**
 * Model-facing response budget. The README promises the model "a summary of a few hundred
 * tokens" however large the repository is; the full map rides in `_meta` for the view. These
 * tests call each tool through an in-memory MCP client against a repository built to be wide
 * (many directories, languages and long paths) and with the store's maximum highlights, and
 * hold every model-visible part of the result (text and structuredContent) to a budget.
 *
 * Tokens are estimated as UTF-8 bytes / 3, deliberately pessimistic for paths and code-ish text
 * (real tokenizers average closer to 4 bytes per token on this content). This fixture's ~80-char
 * paths are longer than most; budgets sit ~20% above what it measures. Measured on the 100k-file
 * synthetic repo on 2026-12-11: show_atlas text 365, highlight_files with 200 full highlights 714
 * (it was 21,555 before the summary capped its highlight list). Since 2026-12-15 `highlight_files`
 * no longer repeats the summary: it says what it marked (a one-file call 188 here, was ~1,000).
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";

// The beforeAll builds a 1,200-file git repo and commits it: a slow CI runner (macOS Intel) can
// take over the 5 s default.
setDefaultTimeout(60_000);
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SUMMARY_HIGHLIGHTS } from "../src/insights.ts";
import { createServer } from "../src/server.ts";
import { AtlasStore } from "../src/store.ts";
import { removeTempDir } from "./support/tmp.ts";

const estimateTokens = (text: string): number => Math.ceil(Buffer.byteLength(text, "utf8") / 3);

interface Measured {
  text: number;
  structured: number;
  isError: boolean;
}

let tmp: string;
let repo: string;
let client: Client;
let server: ReturnType<typeof createServer>;
let store: AtlasStore;
let filePaths: string[];

function git(cwd: string, ...args: string[]): void {
  execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], {
    cwd,
    stdio: "ignore",
  });
}

async function measure(name: string, args: Record<string, unknown>): Promise<Measured> {
  const result = (await client.callTool({ name, arguments: args })) as {
    content: { type: string; text?: string }[];
    structuredContent?: unknown;
    isError?: boolean;
  };
  const text = result.content.map((c) => c.text ?? "").join("\n");
  return {
    text: estimateTokens(text),
    structured: estimateTokens(JSON.stringify(result.structuredContent ?? {})),
    isError: result.isError ?? false,
  };
}

beforeAll(async () => {
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-budget-")));
  repo = path.join(tmp, "a-repository-with-a-fairly-long-directory-name");
  const extensions = ["ts", "py", "go", "rs", "java", "css", "md", "json", "rb", "swift"];
  filePaths = [];
  // 40 top-level directories x 30 files, nested three deep with long names.
  for (let d = 0; d < 40; d++) {
    for (let f = 0; f < 30; f++) {
      const rel = `package-number-${d}/internal/implementation-details/component_${f}_with_a_long_name.${extensions[(d + f) % extensions.length]}`;
      const full = path.join(repo, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, `line of code ${d}-${f}\n`.repeat(10 + ((d * 31 + f * 17) % 300)));
      filePaths.push(rel);
    }
  }
  git(repo, "init", "-q", "-b", "a-feature-branch-with-a-long-descriptive-name");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "init");
  // Churn on many files, so hotspots carry commit counts.
  for (let i = 0; i < 3; i++) {
    for (const rel of filePaths.slice(0, 200)) fs.appendFileSync(path.join(repo, rel), `edit ${i}\n`);
    git(repo, "commit", "-q", "-am", `edit ${i}`);
  }

  store = await AtlasStore.create(repo, { cacheMs: 60_000 });
  server = createServer({
    store,
    loadUi: async () => "<html></html>",
    browserUrl: () => `http://127.0.0.1:43210/?root=${encodeURIComponent(repo)}&token=${"f".repeat(32)}`,
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  client = new Client({ name: "budget-test", version: "0.0.0" });
  await client.connect(clientSide);
  // Building 1,200 files and four commits passed bun's 5 s hook default on a loaded machine.
}, 60_000);

afterAll(async () => {
  await client?.close();
  await server?.close();
  removeTempDir(tmp);
  // Removing the 1,200 files took 3.7 s at a load average of ~52 (bun's hook default is 5 s).
}, 30_000);

describe("model-facing response budget", () => {
  test("show_atlas stays within a few hundred tokens", async () => {
    const r = await measure("show_atlas", {});
    expect(r.isError).toBe(false);
    expect(r.text).toBeLessThanOrEqual(700); // measured 575
    expect(r.structured).toBeLessThanOrEqual(1100); // measured 894
  });

  test("by default the map never rides in structuredContent (--snapshot-in-result is opt-in)", async () => {
    for (const [name, args] of [["show_atlas", {}], ["highlight_files", { files: [] }]] as const) {
      const result = (await client.callTool({ name, arguments: args })) as {
        structuredContent: Record<string, unknown>;
        _meta: Record<string, unknown>;
      };
      expect(result.structuredContent.snapshot).toBeUndefined();
      expect(result.structuredContent.atlasRev).toBeUndefined();
      expect(result._meta.atlas).toBeDefined();
    }
  });

  test("with --snapshot-in-result, structuredContent carries the whole map (the cost the flag warns about)", async () => {
    const flagged = createServer({ store, loadUi: async () => "<html></html>", snapshotInResult: true });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await flagged.connect(serverSide);
    const flaggedClient = new Client({ name: "budget-test-flag", version: "0.0.0" });
    await flaggedClient.connect(clientSide);
    try {
      const result = (await flaggedClient.callTool({ name: "show_atlas", arguments: {} })) as unknown as {
        structuredContent: { snapshot?: { files: unknown[] }; atlasRev?: string };
        _meta: { atlas: { files: unknown[] }; atlasRev: string };
      };
      expect(result.structuredContent.snapshot?.files.length).toBe(result._meta.atlas.files.length);
      expect(result.structuredContent.atlasRev).toBe(result._meta.atlasRev);
      // 1,200 files: far past the default budget, which is why the flag is off by default.
      expect(estimateTokens(JSON.stringify(result.structuredContent))).toBeGreaterThan(10_000);
    } finally {
      await flaggedClient.close();
      await flagged.close();
    }
  });

  test("with --no-app-tools the view's own tools are not listed (hosts that offer every tool to the model)", async () => {
    // Core DeepSeek Harness ignores `visibility: ["app"]` and offers all listed tools to the model
    // (checked 2026-12-20 with dsh 0.2.3-alpha.4 and 0.3.0-rc.4); the dsh plugin passes this flag.
    const listed = async (noAppTools: boolean) => {
      const server = createServer({ store, loadUi: async () => "<html></html>", noAppTools });
      const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
      await server.connect(serverSide);
      const c = new Client({ name: "budget-test-app-tools", version: "0.0.0" });
      await c.connect(clientSide);
      try {
        const { tools } = await c.listTools();
        const { resources } = await c.listResources();
        return { tools: tools.map((t) => t.name).sort(), resources: resources.map((r) => r.uri), schemaBytes: JSON.stringify(tools).length };
      } finally {
        await c.close();
        await server.close();
      }
    };
    const all = await listed(false);
    const lean = await listed(true);
    expect(all.tools).toEqual(["activity_heatmap", "agent_overlaps", "atlas_data", "compare_agents", "compare_folders", "compare_sessions", "file_history", "file_preview", "get_hotspots", "highlight_files", "projects", "search_sessions", "session_digest", "session_recap", "session_stats", "session_timeline", "show_atlas", "top_commands"]);
    expect(lean.tools).toEqual(["activity_heatmap", "agent_overlaps", "compare_agents", "compare_folders", "compare_sessions", "file_history", "get_hotspots", "highlight_files", "projects", "search_sessions", "session_digest", "session_recap", "session_stats", "session_timeline", "show_atlas", "top_commands"]);
    expect(lean.resources).toEqual(all.resources);
    // The two definitions are what a model would have read on every request.
    expect(all.schemaBytes - lean.schemaBytes).toBeGreaterThan(500);
  });

  test("get_hotspots stays small by default and bounded at its maximum limit", async () => {
    const byDefault = await measure("get_hotspots", {});
    expect(byDefault.text).toBeLessThanOrEqual(500); // measured 419
    expect(byDefault.structured).toBeLessThanOrEqual(650); // measured 540
    const max = await measure("get_hotspots", { limit: 50 });
    // An explicit request for 50 files; grows with the limit, not with the repository.
    expect(max.text).toBeLessThanOrEqual(2400); // measured 2,004
    expect(max.structured).toBeLessThanOrEqual(3000); // measured 2,523
  });

  test("highlights cannot grow the summary: 200 highlights with full notes cost what a few do", async () => {
    const note = "n".repeat(280); // the longest note the store keeps
    await measure("highlight_files", {
      files: filePaths.slice(0, SUMMARY_HIGHLIGHTS).map((p) => ({ path: p, kind: "editing", note })),
      replace: true,
    });
    const few = await measure("show_atlas", {});
    await measure("highlight_files", { files: filePaths.slice(0, 100).map((p) => ({ path: p, note })), replace: true });
    await measure("highlight_files", { files: filePaths.slice(100, 200).map((p) => ({ path: p, kind: "issue", note })) });
    const full = await measure("show_atlas", {});
    expect(full.isError).toBe(false);
    expect(full.text).toBeLessThanOrEqual(1300); // measured 1,082
    expect(full.structured).toBeLessThanOrEqual(1800); // measured 1,480
    // Only the "…and N older highlights" line separates the two.
    expect(full.text - few.text).toBeLessThanOrEqual(20);
    expect(full.structured - few.structured).toBeLessThanOrEqual(20);
  });

  test("the summary lists the newest highlights and says how many more the map shows", async () => {
    const result = (await client.callTool({ name: "show_atlas", arguments: {} })) as {
      content: { text: string }[];
      structuredContent: { highlights: { path: string; note?: string }[]; highlightCount: number };
    };
    const text = result.content[0]!.text;
    expect(result.structuredContent.highlightCount).toBe(200);
    expect(result.structuredContent.highlights.length).toBe(SUMMARY_HIGHLIGHTS);
    expect(result.structuredContent.highlights[0]!.path).toBe(filePaths[199]!); // newest first
    expect(result.structuredContent.highlights.every((h) => (h.note ?? "").length <= 80)).toBe(true);
    expect(text).toContain(`…and ${200 - SUMMARY_HIGHLIGHTS} older highlights (all are shown on the map).`);

    // The view still receives every highlight with its full note.
    const data = (await client.callTool({ name: "atlas_data", arguments: { highlights_only: true } })) as {
      structuredContent: { highlights: { note?: string }[] };
    };
    expect(data.structuredContent.highlights.length).toBe(200);
    expect(data.structuredContent.highlights[0]!.note!.length).toBe(280);
  });
  test("highlight_files replies with what it marked, not the whole summary again", async () => {
    // It used to repeat the show_atlas summary on every call: 1,082 text / 1,480 structured
    // tokens here for any call, a single file included.
    const note = "n".repeat(280);
    await measure("highlight_files", { files: filePaths.slice(0, 100).map((p) => ({ path: p, note })), replace: true });
    const shown = await measure("show_atlas", {});
    const one = await measure("highlight_files", { files: [{ path: filePaths[150]!, kind: "reading", note: "checking the request handler" }] });
    expect(one.isError).toBe(false);
    expect(one.text).toBeLessThanOrEqual(230); // measured 188 (the long browser link here is 50 of it)
    expect(one.structured).toBeLessThanOrEqual(270); // measured 225
    expect(one.text * 4).toBeLessThan(shown.text);
    // The most a call can ask for (100 files, the longest notes): still a fraction of the summary.
    const most = await measure("highlight_files", { files: filePaths.slice(100, 200).map((p) => ({ path: p, kind: "issue", note })) });
    expect(most.text).toBeLessThanOrEqual(770); // measured 641 (was 1,082)
    expect(most.structured).toBeLessThanOrEqual(900); // measured 756 (was 1,480)
    expect(most.text).toBeLessThan(shown.text);

    const result = (await client.callTool({ name: "highlight_files", arguments: { files: [{ path: filePaths[3]!, kind: "done" }] } })) as unknown as {
      content: { text: string }[];
      structuredContent: { root: string; view: object; highlightedCount: number; highlightCount: number };
      _meta: { atlas: { highlights: unknown[] } };
    };
    const text = result.content[0]!.text;
    expect(text).toStartWith(`Highlighted 1 file on the map of ${path.basename(repo)}:\n- [done] ${filePaths[3]}`);
    expect(text).toContain("call show_atlas");
    expect(text).not.toContain("Hotspots");
    expect(text).not.toContain("Languages:");
    expect(result.structuredContent).toMatchObject({ root: repo, view: {}, highlightedCount: 1, highlightCount: 200 });
    // The view still gets the whole map with every highlight.
    expect(result._meta.atlas.highlights.length).toBe(200);
  });
});
