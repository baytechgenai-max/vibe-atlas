/**
 * The view's two data sources against the real server: an idle poll sends back what the last
 * reply offered (`since` over MCP, `If-None-Match` over HTTP), gets the small "not modified"
 * answer, and still hands the app the right highlights and map. The MCP source's App Bridge call
 * is routed to a real MCP client, and the HTTP source's `fetch` to a real companion.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { McpSource } from "../../frontend/src/source/mcp.ts";
import { HttpSource } from "../../frontend/src/source/http.ts";
import { startCompanion, type Companion } from "../src/companion.ts";
import { createServer } from "../src/server.ts";
import { AtlasStore } from "../src/store.ts";
import type { AtlasSnapshot } from "../src/types.ts";
import { removeTempDir } from "./support/tmp.ts";

let tmp: string;
let repo: string;
let store: AtlasStore;

beforeAll(async () => {
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-source-rev-")));
  repo = path.join(tmp, "project");
  fs.mkdirSync(path.join(repo, "src"), { recursive: true });
  fs.writeFileSync(path.join(repo, "src/a.ts"), "export const a = 1;\n".repeat(10));
  fs.writeFileSync(path.join(repo, "README.md"), "# Project\n");
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repo });
  store = await AtlasStore.create(repo);
});

afterAll(() => {
  removeTempDir(tmp);
});

describe("McpSource", () => {
  let client: Client;
  let source: McpSource;
  const sent: Record<string, unknown>[] = [];
  const replies: Record<string, unknown>[] = [];

  beforeAll(async () => {
    const server = createServer({ store, loadUi: async () => "<!DOCTYPE html>" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    client = new Client({ name: "source-test", version: "0.0.0" });
    await client.connect(clientSide);
    source = new McpSource();
    // Stand in for the host: the App Bridge call becomes a direct tool call.
    const app = (source as unknown as { app: { callServerTool: unknown } }).app;
    app.callServerTool = async (params: { name: string; arguments: Record<string, unknown> }) => {
      sent.push(params.arguments);
      const result = (await client.callTool(params)) as { structuredContent?: Record<string, unknown> };
      replies.push(result.structuredContent ?? {});
      return result;
    };
  });

  afterAll(async () => {
    await client.close();
  });

  test("highlight polls send since, reuse the list while idle, and pick up a change", async () => {
    store.setHighlights(repo, [{ path: "README.md", kind: "reading" }], true);
    const first = await source.highlights(repo);
    expect(sent.at(-1)?.since).toBeUndefined();
    expect(first.map((h) => h.path)).toEqual(["README.md"]);

    const idle = await source.highlights(repo);
    expect(sent.at(-1)?.since).toBe(replies.at(-2)?.rev);
    expect(replies.at(-1)?.notModified).toBe(true);
    expect(idle).toBe(first); // the same array: nothing new for the poller

    store.setHighlights(repo, [{ path: "src/a.ts", kind: "editing" }]);
    const moved = await source.highlights(repo);
    expect(replies.at(-1)?.notModified).toBeUndefined();
    expect(moved.map((h) => h.path)).toEqual(["README.md", "src/a.ts"]);
  });

  test("snapshot reads rebuild the map from a not-modified reply, with moved highlights", async () => {
    const first = await source.snapshot(repo);
    expect(first.files.map((f) => f[0]).sort()).toEqual(["README.md", "src/a.ts"]);

    store.setHighlights(repo, [{ path: "src/a.ts", kind: "done" }], true);
    const next = await source.snapshot(repo);
    expect(replies.at(-1)).toMatchObject({ notModified: true });
    expect(replies.at(-1)?.snapshot).toBeUndefined();
    expect(next.files).toBe(first.files);
    expect(next.highlights.map((h) => [h.path, h.kind])).toEqual([["src/a.ts", "done"]]);

    const idle = await source.snapshot(repo);
    expect(replies.at(-1)?.highlights).toBeUndefined();
    expect(idle.highlights).toEqual(next.highlights);
  });

  /** Feeds a tool result to the view as the host would push it. */
  async function push(result: Record<string, unknown>): Promise<AtlasSnapshot[]> {
    const seen: AtlasSnapshot[] = [];
    const onToolResult = (source as unknown as {
      onToolResult(r: unknown, onSnapshot: (s: AtlasSnapshot) => void, onError: (m: string) => void): Promise<void>;
    }).onToolResult.bind(source);
    await onToolResult(result, (snapshot) => seen.push(snapshot), (message) => {
      throw new Error(message);
    });
    return seen;
  }

  test("after a map read, the next highlight poll is not modified", async () => {
    store.setHighlights(repo, [{ path: "README.md", kind: "issue" }], true);
    const map = await source.snapshot(repo);
    const list = await source.highlights(repo);
    expect(sent.at(-1)?.since).toBe(String(replies.at(-2)?.rev).split(".")[1]);
    expect(replies.at(-1)?.notModified).toBe(true);
    expect(list).toBe(map.highlights);
    expect(list.map((h) => [h.path, h.kind])).toEqual([["README.md", "issue"]]);
  });

  test("a pushed result with _meta seeds both revisions: no read, and the next poll is not modified", async () => {
    const result = await client.callTool({ name: "highlight_files", arguments: { files: [{ path: "src/a.ts", kind: "editing" }] } });
    expect(typeof (result._meta as Record<string, unknown>).atlasRev).toBe("string");
    const before = sent.length;
    const [snapshot] = await push(result);
    expect(sent.length).toBe(before); // the map came with the result
    const list = await source.highlights(repo);
    expect(replies.at(-1)?.notModified).toBe(true);
    expect(list).toBe(snapshot!.highlights);
    expect(list.map((h) => h.path)).toEqual(["README.md", "src/a.ts"]);
  });

  test("a host that strips _meta: one small map read after a push, then a not-modified poll", async () => {
    const result = await client.callTool({ name: "highlight_files", arguments: { files: [{ path: "README.md", kind: "done" }], replace: true } });
    const { _meta: _stripped, ...stripped } = result;
    const before = sent.length;
    const [snapshot] = await push(stripped);
    expect(sent.length).toBe(before + 1);
    expect(replies.at(-1)).toMatchObject({ notModified: true, highlights: [{ path: "README.md", kind: "done" }] });
    const list = await source.highlights(repo);
    expect(sent.length).toBe(before + 2);
    expect(replies.at(-1)?.notModified).toBe(true);
    expect(list).toBe(snapshot!.highlights);

    // A real change afterwards still arrives in full.
    store.setHighlights(repo, [{ path: "src/a.ts", kind: "planned" }]);
    const moved = await source.highlights(repo);
    expect(replies.at(-1)?.notModified).toBeUndefined();
    expect(moved.map((h) => h.path)).toEqual(["README.md", "src/a.ts"]);
  });

  test("--snapshot-in-result: a stripped host's view renders from structuredContent with no tool call", async () => {
    const flagged = createServer({ store, loadUi: async () => "<!DOCTYPE html>", snapshotInResult: true });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await flagged.connect(serverSide);
    const flaggedClient = new Client({ name: "source-test-flag", version: "0.0.0" });
    await flaggedClient.connect(clientSide);
    try {
      const result = await flaggedClient.callTool({ name: "highlight_files", arguments: { files: [{ path: "src/a.ts", kind: "issue" }], replace: true } });
      const { _meta: meta, ...stripped } = result;
      const structured = stripped.structuredContent as Record<string, unknown>;
      expect(structured.atlasRev).toBe((meta as Record<string, unknown>).atlasRev);
      const before = sent.length;
      const [snapshot] = await push(stripped);
      expect(sent.length).toBe(before); // no atlas_data read: works where app tool calls are denied
      expect(snapshot!.files.map((f) => f[0]).sort()).toEqual(["README.md", "src/a.ts"]);
      expect(snapshot!.highlights.map((h) => [h.path, h.kind])).toEqual([["src/a.ts", "issue"]]);
      // The revision came along too, so a poll (where allowed) is "not modified".
      const list = await source.highlights(repo);
      expect(replies.at(-1)?.notModified).toBe(true);
      expect(list).toBe(snapshot!.highlights);
    } finally {
      await flaggedClient.close();
    }
  });

  test("an old server without revisions still works: full replies, no since", async () => {
    const old = new McpSource();
    const oldSent: Record<string, unknown>[] = [];
    const app = (old as unknown as { app: { callServerTool: unknown } }).app;
    app.callServerTool = async (params: { name: string; arguments: Record<string, unknown> }) => {
      oldSent.push(params.arguments);
      const result = (await client.callTool({ name: params.name, arguments: { ...params.arguments, since: undefined } })) as {
        structuredContent?: Record<string, unknown>;
      };
      const { rev: _rev, ...rest } = result.structuredContent ?? {};
      return { ...result, structuredContent: rest };
    };
    const map = await old.snapshot(repo);
    const first = await old.highlights(repo);
    const second = await old.highlights(repo);
    expect(oldSent.every((args) => args.since === undefined)).toBe(true);
    expect(first.map((h) => h.path)).toEqual(map.highlights.map((h) => h.path));
    expect(second).toEqual(first);
  });
});

describe("HttpSource", () => {
  let companion: Companion;
  const realFetch = globalThis.fetch;
  const statuses: number[] = [];

  beforeAll(async () => {
    companion = await startCompanion({ store, loadUi: async () => "<!DOCTYPE html>", port: 0 });
    const base = `http://127.0.0.1:${companion.port}`;
    globalThis.fetch = (async (input: string, init?: RequestInit) => {
      const response = await realFetch(new URL(input, base), init);
      statuses.push(response.status);
      return response;
    }) as typeof fetch;
  });

  afterAll(async () => {
    globalThis.fetch = realFetch;
    await companion.close();
  });

  test("highlight polls revalidate with If-None-Match and reuse the body on 304", async () => {
    const source = new HttpSource(new URL(companion.url()).search);
    store.setHighlights(repo, [{ path: "README.md" }], true);
    const first = await source.highlights();
    const idle = await source.highlights();
    expect(statuses.slice(-2)).toEqual([200, 304]);
    expect(idle).toBe(first);

    store.setHighlights(repo, [{ path: "src/a.ts" }]);
    const moved = await source.highlights();
    expect(statuses.at(-1)).toBe(200);
    expect(moved.map((h) => h.path)).toEqual(["README.md", "src/a.ts"]);
  });

  test("a rescan that finds the same tree is a 304 and returns the map it had", async () => {
    const source = new HttpSource(new URL(companion.url()).search);
    const first = await source.reload();
    const again = await source.reload();
    expect(statuses.at(-1)).toBe(304);
    expect(again).toBe(first);
  });

  test("after a map read, the first highlight poll is already a 304", async () => {
    const source = new HttpSource(new URL(companion.url()).search);
    store.setHighlights(repo, [{ path: "README.md", kind: "reading" }], true);
    const map = await source.reload();
    expect(statuses.at(-1)).toBe(200);
    const list = await source.highlights();
    expect(statuses.at(-1)).toBe(304);
    expect(list).toBe(map.highlights);

    store.setHighlights(repo, [{ path: "src/a.ts" }]);
    const moved = await source.highlights();
    expect(statuses.at(-1)).toBe(200);
    expect(moved.map((h) => h.path)).toEqual(["README.md", "src/a.ts"]);
  });
});
