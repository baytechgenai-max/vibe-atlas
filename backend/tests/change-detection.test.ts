/**
 * Change detection for the view's polls: a poll that sends back the revision of its last reply
 * gets a tiny "not modified" answer while nothing changed, over MCP (`since`) and over the
 * companion's HTTP endpoints (`If-None-Match` → 304). Clients that send neither get the full
 * replies they always got.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { startCompanion, type Companion } from "../src/companion.ts";
import { etagMatches, filesRevision, splitMapRevision } from "../src/revision.ts";
import { createServer } from "../src/server.ts";
import { AtlasStore } from "../src/store.ts";
import type { AtlasSnapshot, Highlight } from "../src/types.ts";
import { removeTempDir } from "./support/tmp.ts";

let tmp: string;
let repo: string;

function write(rel: string, content: string): void {
  const full = path.join(repo, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

beforeAll(() => {
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-revision-")));
  repo = path.join(tmp, "project");
  fs.mkdirSync(repo);
  write("src/a.ts", "export const a = 1;\n".repeat(20));
  write("src/b.ts", "export const b = 2;\n".repeat(5));
  write("README.md", "# Project\n");
  execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "init", "-q", "-b", "main"], { cwd: repo });
  execFileSync("git", ["add", "-A"], { cwd: repo });
  execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "commit", "-q", "-m", "init"], { cwd: repo });
});

afterAll(() => {
  removeTempDir(tmp);
});

describe("revisions", () => {
  test("a rescan of an unchanged tree keeps its files revision; an edit changes it", async () => {
    const store = await AtlasStore.create(repo, { cacheMs: 0 });
    const first = await store.revisedSnapshot(repo, true);
    const again = await store.revisedSnapshot(repo, true);
    expect(again.snapshot.scannedAt).toBeGreaterThanOrEqual(first.snapshot.scannedAt);
    expect(again.filesRev).toBe(first.filesRev);
    expect(filesRevision(again.snapshot)).toBe(first.filesRev);

    write("src/b.ts", "export const b = 3;\n".repeat(6));
    const edited = await store.revisedSnapshot(repo, true);
    expect(edited.filesRev).not.toBe(first.filesRev);
    write("src/b.ts", "export const b = 2;\n".repeat(5)); // restore for the other tests
    expect((await store.revisedSnapshot(repo, true)).filesRev).toBe(first.filesRev);
  });

  test("a highlight revision changes on every change, differs per directory and per process", async () => {
    const store = await AtlasStore.create(repo);
    const sub = path.join(repo, "src");
    const start = store.revisedHighlights(repo).rev;
    store.setHighlights(repo, [{ path: "README.md" }]);
    const one = store.revisedHighlights(repo).rev;
    store.setHighlights(repo, [{ path: "README.md" }]); // same file again: newer `at`, new revision
    const two = store.revisedHighlights(repo).rev;
    store.setHighlights(sub, [{ path: "a.ts" }]);
    store.clearHighlights(repo);
    const cleared = store.revisedHighlights(repo).rev;
    expect(new Set([start, one, two, cleared, store.revisedHighlights(sub).rev]).size).toBe(5);

    const restarted = await AtlasStore.create(repo);
    restarted.setHighlights(repo, [{ path: "README.md" }]);
    expect(restarted.revisedHighlights(repo).rev).not.toBe(one);
  });

  test("ETag matching follows If-None-Match: lists, weak tags and *", () => {
    expect(etagMatches(undefined, "x")).toBe(false);
    expect(etagMatches('"x"', "x")).toBe(true);
    expect(etagMatches('W/"x"', "x")).toBe(true);
    expect(etagMatches('"y", "x"', "x")).toBe(true);
    expect(etagMatches("*", "x")).toBe(true);
    expect(etagMatches('"x2"', "x")).toBe(false);
    expect(splitMapRevision("abc.def-1")).toEqual({ files: "abc", highlights: "def-1" });
    expect(splitMapRevision("garbage")).toEqual({ files: "", highlights: "" });
    expect(splitMapRevision(undefined)).toEqual({ files: "", highlights: "" });
  });
});

describe("MCP atlas_data with since", () => {
  let client: Client;
  let store: AtlasStore;
  type Reply = { structuredContent?: Record<string, unknown>; content?: { text?: string }[]; isError?: boolean };
  const call = async (args: Record<string, unknown>): Promise<Reply> =>
    (await client.callTool({ name: "atlas_data", arguments: args })) as Reply;
  /** Serialized size, not counting the (long, temporary) root path it names. */
  const bytes = (reply: Reply) => Buffer.byteLength(JSON.stringify(reply)) - repo.length;

  beforeAll(async () => {
    store = await AtlasStore.create(repo);
    const server = createServer({ store, loadUi: async () => "<!DOCTYPE html>" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    client = new Client({ name: "revision-test", version: "0.0.0" });
    await client.connect(clientSide);
  });

  afterAll(async () => {
    await client.close();
  });

  test("a highlight poll without since is the full reply, now with a rev (old views keep working)", async () => {
    store.setHighlights(repo, [{ path: "src/a.ts", kind: "editing", note: "x".repeat(200) }]);
    const full = await call({ highlights_only: true });
    expect((full.structuredContent?.highlights as Highlight[]).map((h) => h.path)).toEqual(["src/a.ts"]);
    expect(typeof full.structuredContent?.rev).toBe("string");
    expect(full.structuredContent?.notModified).toBeUndefined();
  });

  test("an unchanged highlight poll is answered with notModified, and a change brings the list back", async () => {
    const full = await call({ highlights_only: true });
    const rev = full.structuredContent!.rev as string;
    const idle = await call({ highlights_only: true, since: rev });
    expect(idle.structuredContent).toEqual({ root: repo, rev, notModified: true });
    expect(idle.content?.[0]?.text).toBe("not modified");
    expect(bytes(idle)).toBeLessThan(200);
    expect(bytes(idle)).toBeLessThan(bytes(full) / 2);

    store.setHighlights(repo, [{ path: "README.md", kind: "done" }]);
    const moved = await call({ highlights_only: true, since: rev });
    expect(moved.structuredContent?.notModified).toBeUndefined();
    expect((moved.structuredContent?.highlights as Highlight[]).map((h) => h.path)).toEqual(["src/a.ts", "README.md"]);
    expect(moved.structuredContent?.rev).not.toBe(rev);

    const stale = await call({ highlights_only: true, since: "not-a-revision" });
    expect(stale.structuredContent?.highlights).toBeDefined();
  });

  test("a snapshot read sends only what moved: nothing, or just the highlights", async () => {
    const full = await call({});
    const snapshot = full.structuredContent?.snapshot as AtlasSnapshot;
    const rev = full.structuredContent!.rev as string;
    expect(snapshot.files.length).toBe(3);

    const idle = await call({ since: rev });
    expect(idle.structuredContent).toMatchObject({ root: repo, rev, notModified: true });
    expect(idle.structuredContent?.highlights).toBeUndefined();
    expect(idle.structuredContent?.snapshot).toBeUndefined();
    expect(bytes(idle)).toBeLessThan(200);

    store.setHighlights(repo, [{ path: "src/b.ts", kind: "planned" }]);
    const moved = await call({ since: rev });
    expect(moved.structuredContent?.notModified).toBe(true);
    expect(moved.structuredContent?.snapshot).toBeUndefined();
    expect((moved.structuredContent?.highlights as Highlight[]).map((h) => h.path)).toContain("src/b.ts");
    expect(moved.structuredContent?.rev).not.toBe(rev);
    expect(splitMapRevision(moved.structuredContent!.rev as string).files).toBe(splitMapRevision(rev).files);
  });

  test("a rescan that finds new files returns the full map; one that finds nothing new does not", async () => {
    const first = await call({ rescan: true });
    const rev = first.structuredContent!.rev as string;
    expect((await call({ rescan: true, since: rev })).structuredContent?.notModified).toBe(true);

    write("src/c.ts", "export const c = 3;\n");
    try {
      const grown = await call({ rescan: true, since: rev });
      expect(grown.structuredContent?.notModified).toBeUndefined();
      expect((grown.structuredContent?.snapshot as AtlasSnapshot).files.map((f) => f[0])).toContain("src/c.ts");
    } finally {
      fs.rmSync(path.join(repo, "src/c.ts"));
      await store.snapshot(repo, true);
    }
  });
});

describe("companion ETags", () => {
  let companion: Companion;
  let store: AtlasStore;

  function get(endpoint: string, headers: Record<string, string> = {}): Promise<{ status: number; body: string; etag?: string }> {
    const url = new URL(companion.url());
    const [pathname, query] = endpoint.split("?");
    url.pathname = pathname!;
    for (const [key, value] of new URLSearchParams(query ?? "")) url.searchParams.set(key, value);
    return new Promise((resolve, reject) => {
      const req = http.get(url, { headers }, (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => (body += chunk));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body, etag: res.headers.etag }));
      });
      req.on("error", reject);
    });
  }

  beforeAll(async () => {
    store = await AtlasStore.create(repo);
    companion = await startCompanion({ store, loadUi: async () => "<!DOCTYPE html>", port: 0 });
  });

  afterAll(async () => {
    await companion.close();
  });

  test("highlights: 200 with an ETag, 304 with no body while unchanged, 200 after a change", async () => {
    store.setHighlights(repo, [{ path: "README.md" }], true);
    const first = await get("/api/highlights");
    expect(first.status).toBe(200);
    expect(first.etag).toMatch(/^".+"$/);
    expect((JSON.parse(first.body) as { highlights: Highlight[] }).highlights.length).toBe(1);

    const idle = await get("/api/highlights", { "If-None-Match": first.etag! });
    expect(idle.status).toBe(304);
    expect(idle.body).toBe("");
    expect(idle.etag).toBe(first.etag);

    store.setHighlights(repo, [{ path: "src/a.ts" }]);
    const moved = await get("/api/highlights", { "If-None-Match": first.etag! });
    expect(moved.status).toBe(200);
    expect(moved.etag).not.toBe(first.etag);
    expect((JSON.parse(moved.body) as { highlights: Highlight[] }).highlights.length).toBe(2);
  });

  test("atlas: 304 while the map is unchanged, also across a rescan; 200 once highlights move", async () => {
    const first = await get("/api/atlas");
    expect(first.status).toBe(200);
    expect(await get("/api/atlas", { "If-None-Match": first.etag! })).toMatchObject({ status: 304, body: "" });
    expect((await get("/api/atlas?rescan=1", { "If-None-Match": first.etag! })).status).toBe(304);

    store.setHighlights(repo, [{ path: "src/b.ts" }]);
    const moved = await get("/api/atlas", { "If-None-Match": first.etag! });
    expect(moved.status).toBe(200);
    expect((JSON.parse(moved.body) as { snapshot: AtlasSnapshot }).snapshot.highlights.map((h) => h.path)).toContain("src/b.ts");
  });

  test("a request without If-None-Match always gets the full body", async () => {
    const plain = await get("/api/highlights");
    expect(plain.status).toBe(200);
    expect(plain.body).toContain('"highlights"');
  });
});
