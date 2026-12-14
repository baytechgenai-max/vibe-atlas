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

/** Waits for `ready()`, checking each macrotask; fails after `ms` instead of spinning on after a test timeout. */
async function until(ready: () => boolean, what: string, ms = 20_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!ready()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

describe("HttpSource", () => {
  let companion: Companion;
  const realFetch = globalThis.fetch;
  const statuses: number[] = [];

  beforeAll(async () => {
    // Polls are held until something changes; a short hold keeps the idle cases quick.
    companion = await startCompanion({ store, loadUi: async () => "<!DOCTYPE html>", port: 0, holdMs: 300 });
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

  test("a held poll answers as soon as the highlights change, not at the end of the hold", async () => {
    // The default 25 s hold: if the change did not wake the poll, this test would time out.
    const holding = await startCompanion({ store, loadUi: async () => "<!DOCTYPE html>", port: 0 });
    const base = `http://127.0.0.1:${holding.port}`;
    const source = new HttpSource(new URL(holding.url()).search);
    globalThis.fetch = (async (input: string, init?: RequestInit) => realFetch(new URL(input, base), init)) as typeof fetch;
    try {
      store.setHighlights(repo, [{ path: "README.md" }], true);
      await source.highlights(); // learns that the server holds polls
      expect(source.holdsPolls()).toBe(true);
      const held = source.highlights(repo, { hold: true });
      // Change the list once the request is waiting on the store.
      const waiting = () => (store as unknown as { waiters: Map<string, Set<unknown>> }).waiters.get(repo)?.size ?? 0;
      await until(() => waiting() > 0, "the poll to be held");
      store.setHighlights(repo, [{ path: "src/a.ts" }]);
      const moved = await held;
      expect(moved.map((h) => h.path)).toEqual(["README.md", "src/a.ts"]);
    } finally {
      globalThis.fetch = (async (input: string, init?: RequestInit) => {
        const response = await realFetch(new URL(input, `http://127.0.0.1:${companion.port}`), init);
        statuses.push(response.status);
        return response;
      }) as typeof fetch;
      await holding.close();
    }
  });

  test("a poll is held only when the caller asks (never the first after a start or Retry)", async () => {
    const source = new HttpSource(new URL(companion.url()).search);
    store.setHighlights(repo, [{ path: "README.md" }], true);
    await source.highlights(repo);
    // Nothing changes. Unheld: an immediate 304. Held: the server waits out its 300 ms hold.
    const sent: string[] = [];
    const counting = globalThis.fetch;
    globalThis.fetch = ((input: string, init?: RequestInit) => {
      sent.push(String(input));
      return counting(input, init);
    }) as typeof fetch;
    try {
      await source.highlights(repo);
      await source.highlights(repo, { hold: true });
    } finally {
      globalThis.fetch = counting;
    }
    expect(sent[0]).not.toContain("wait=");
    expect(sent[1]).toContain("wait=300");
    expect(statuses.slice(-2)).toEqual([304, 304]);
  });

  test("a held poll gives up quietly when the tab goes away", async () => {
    store.setHighlights(repo, [{ path: "README.md" }], true);
    const { rev } = store.revisedHighlights(repo);
    const gone = new AbortController();
    const url = new URL(companion.url());
    url.pathname = "/api/highlights";
    url.searchParams.set("wait", "300");
    const request = realFetch(url, { headers: { "If-None-Match": `"${rev}"` }, signal: gone.signal }).catch(() => "aborted");
    const waiting = () => (store as unknown as { waiters: Map<string, Set<unknown>> }).waiters.get(repo)?.size ?? 0;
    await until(() => waiting() > 0, "the poll to be held");
    gone.abort();
    expect(await request).toBe("aborted");
    // The server dropped its waiter with the connection, so nothing is left to wake.
    await until(() => waiting() === 0, "the held poll to be dropped");
    expect(waiting()).toBe(0);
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
