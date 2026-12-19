/**
 * Hosts that show a view's tool calls to the user (Open WebUI 0.14.3 asks "Tool call: … Cancel /
 * Confirm" before each one, with the arguments): the view names its folder without an absolute
 * path, learns from the server whether files are watched (it polls on its own only then), and
 * notices a call that a person had to approve. The view's App Bridge call is routed to a real
 * MCP client on the real server.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { McpSource } from "../../frontend/src/source/mcp.ts";
import { GATE_MS } from "../../frontend/src/core/capabilities.ts";
import { createServer, type ServerDeps } from "../src/server.ts";
import { AtlasStore } from "../src/store.ts";
import type { AtlasSnapshot } from "../src/types.ts";
import { removeTempDir } from "./support/tmp.ts";

let tmp: string;
let repo: string;
let outside: string;

beforeAll(() => {
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-consent-")));
  repo = path.join(tmp, "project");
  outside = path.join(tmp, "elsewhere");
  fs.mkdirSync(path.join(repo, "src", "deep"), { recursive: true });
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(repo, "src/a.ts"), "export const a = 1;\n".repeat(10));
  fs.writeFileSync(path.join(repo, "src/deep/b.ts"), "export const b = 2;\n");
  fs.writeFileSync(path.join(repo, "README.md"), "# Project\n");
  fs.writeFileSync(path.join(outside, "c.ts"), "export const c = 3;\n");
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repo });
});

afterAll(() => {
  removeTempDir(tmp);
});

/** A server and a view wired the way a host wires them; `delay` holds each view call (ms of the view's clock). */
async function wire(deps: Partial<ServerDeps> = {}, storeOptions: { allowAnyPath?: boolean } = {}) {
  const store = await AtlasStore.create(repo, storeOptions);
  const server = createServer({ store, loadUi: async () => "<!DOCTYPE html>", ...deps });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: "consent-test", version: "0.0.0" });
  await client.connect(clientSide);
  const source = new McpSource();
  let clock = 0;
  let delay = 0;
  source.now = () => clock;
  const sent: { name: string; arguments: Record<string, unknown> }[] = [];
  const app = (source as unknown as { app: { callServerTool: unknown } }).app;
  app.callServerTool = async (params: { name: string; arguments: Record<string, unknown> }) => {
    sent.push(params);
    const result = await client.callTool(params);
    clock += delay; // the host held the call this long (a person reading the dialog)
    return result;
  };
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
  const strip = (result: Record<string, unknown>) => {
    const { _meta: _dropped, ...rest } = result;
    return rest;
  };
  return {
    store,
    client,
    source,
    sent,
    push,
    strip,
    hold(ms: number) {
      delay = ms;
    },
    close: () => client.close(),
  };
}

/** Every string anywhere in `value`. */
function strings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (value && typeof value === "object") return Object.values(value).flatMap(strings);
  return [];
}

describe("no absolute path in the view's own tool calls", () => {
  test("map read, polls and a preview after a stripped show_atlas name the folder by a relative ref", async () => {
    const w = await wire();
    try {
      const shown = (await w.client.callTool({ name: "show_atlas", arguments: {} })) as Record<string, unknown>;
      expect((shown.structuredContent as Record<string, unknown>).ref).toBe(".");
      const [snapshot] = await w.push(w.strip(shown)); // the host dropped `_meta`: the view reads the map
      expect(snapshot!.root).toBe(repo);
      await w.source.highlights(snapshot!.root);
      await w.source.highlights(snapshot!.root);
      await w.source.preview(snapshot!.root, "src/a.ts");
      await w.source.reload(snapshot!.root);
      expect(w.sent.map((call) => call.name)).toEqual(["atlas_data", "atlas_data", "atlas_data", "file_preview", "atlas_data"]);
      for (const call of w.sent) {
        expect(call.arguments.path).toBe(".");
        for (const text of strings(call.arguments)) {
          expect(text.includes(tmp)).toBe(false);
          expect(path.isAbsolute(text)).toBe(false);
        }
      }
    } finally {
      await w.close();
    }
  });

  test("a subfolder is named relative to the workspace root, and a pushed map with _meta needs no read", async () => {
    const w = await wire();
    try {
      const shown = (await w.client.callTool({ name: "show_atlas", arguments: { path: "src" } })) as Record<string, unknown>;
      expect((shown.structuredContent as Record<string, unknown>).ref).toBe("src");
      const [snapshot] = await w.push(shown);
      expect(w.sent).toEqual([]);
      const list = await w.source.highlights(snapshot!.root);
      expect(list).toEqual([]);
      expect(w.sent[0]!.arguments.path).toBe("src");
    } finally {
      await w.close();
    }
  });

  test("a folder outside the root (--allow-any-path) travels as an opaque handle the server maps back", async () => {
    const w = await wire({}, { allowAnyPath: true });
    try {
      const shown = (await w.client.callTool({ name: "show_atlas", arguments: { path: outside } })) as Record<string, unknown>;
      const ref = (shown.structuredContent as Record<string, unknown>).ref as string;
      expect(ref).toMatch(/^@[0-9a-f]{12}$/);
      expect(await w.store.resolveDir(ref)).toBe(outside);
      expect(w.store.refOf(outside)).toBe(ref); // stable for the folder
      const [snapshot] = await w.push(w.strip(shown));
      expect(snapshot!.files.map((f) => f[0])).toEqual(["c.ts"]);
      await w.source.highlights(snapshot!.root);
      for (const call of w.sent) {
        expect(call.arguments.path).toBe(ref);
        expect(strings(call.arguments).some((text) => text.includes(tmp))).toBe(false);
      }
    } finally {
      await w.close();
    }
  });

  test("refs: the root is '.', subfolders use '/', and a stale handle says what to do", async () => {
    const store = await AtlasStore.create(repo);
    expect(store.refOf(repo)).toBe(".");
    expect(store.refOf(path.join(repo, "src", "deep"))).toBe("src/deep");
    expect(await store.resolveDir("src/deep")).toBe(path.join(repo, "src", "deep"));
    await expect(store.resolveDir("@0123456789ab")).rejects.toThrow(/no longer known to the server/);
    // A handle never reaches outside the root unless the server allows it: it is only handed out
    // for a folder `resolveDir` already allowed.
    await expect(store.resolveDir(outside)).rejects.toThrow(/outside the workspace root/);
  });
});

describe("the view learns whether the server watches files", () => {
  test("no --live: no watcher in the result or the replies, so a host view stands by", async () => {
    const w = await wire();
    try {
      const shown = (await w.client.callTool({ name: "show_atlas", arguments: {} })) as Record<string, unknown>;
      expect((shown._meta as Record<string, unknown>).atlasLive).toBeUndefined();
      await w.push(w.strip(shown));
      expect(w.source.liveWatcher()).toBeNull();
    } finally {
      await w.close();
    }
  });

  test("--live: the pushed result says so in _meta; a stripped host learns it from the map read and polls", async () => {
    let mode = "starting";
    const w = await wire({ liveMode: () => mode });
    try {
      const shown = (await w.client.callTool({ name: "show_atlas", arguments: {} })) as Record<string, unknown>;
      expect((shown._meta as Record<string, unknown>).atlasLive).toBe("starting");
      // The model-facing structured content does not grow a watcher field.
      expect((shown.structuredContent as Record<string, unknown>).live).toBeUndefined();
      await w.push(shown);
      expect(w.source.liveWatcher()).toBe("starting");

      const stripped = await wire({ liveMode: () => mode });
      try {
        const again = (await stripped.client.callTool({ name: "show_atlas", arguments: {} })) as Record<string, unknown>;
        const [snapshot] = await stripped.push(stripped.strip(again));
        expect(stripped.source.liveWatcher()).toBe("starting");
        mode = "events";
        await stripped.source.highlights(snapshot!.root);
        expect(stripped.source.liveWatcher()).toBe("events");
      } finally {
        await stripped.close();
      }
    } finally {
      await w.close();
    }
  });
});

describe("a call that a person approved", () => {
  test("a map read held past the gate marks the host as one that asks; quick calls do not", async () => {
    const w = await wire();
    try {
      const shown = (await w.client.callTool({ name: "show_atlas", arguments: {} })) as Record<string, unknown>;
      w.hold(200);
      const [snapshot] = await w.push(w.strip(shown));
      await w.source.highlights(snapshot!.root);
      expect(w.source.gated()).toBe(false);
      w.hold(GATE_MS + 500);
      await w.source.highlights(snapshot!.root);
      expect(w.source.gated()).toBe(true);
    } finally {
      await w.close();
    }
  });

  test("a map read slow because the server scanned (its reply's ms) is not taken for a person approving", async () => {
    const w = await wire();
    try {
      const shown = (await w.client.callTool({ name: "show_atlas", arguments: {} })) as Record<string, unknown>;
      const app = (w.source as unknown as { app: { callServerTool: (p: unknown) => Promise<Record<string, unknown>> } }).app;
      const forward = app.callServerTool;
      let clock = 0;
      w.source.now = () => clock;
      app.callServerTool = async (params) => {
        const result = await forward(params);
        const structured = result.structuredContent as Record<string, unknown>;
        expect(typeof structured.ms).toBe("number"); // the server says how long it worked
        clock += GATE_MS + 2000; // a scan on a loaded machine...
        structured.ms = (structured.ms as number) + GATE_MS + 1900; // ...that the server timed
        return result;
      };
      await w.push(w.strip(shown));
      expect(w.source.gated()).toBe(false);
    } finally {
      await w.close();
    }
  });

  test("a slow forced rescan (the Rescan button) is not taken for a person approving", async () => {
    const w = await wire();
    try {
      const shown = (await w.client.callTool({ name: "show_atlas", arguments: {} })) as Record<string, unknown>;
      const [snapshot] = await w.push(shown);
      w.hold(GATE_MS * 3);
      await w.source.reload(snapshot!.root);
      expect(w.source.gated()).toBe(false);
    } finally {
      await w.close();
    }
  });

  test("a refused call that took a person's time counts too", async () => {
    const w = await wire();
    try {
      const shown = (await w.client.callTool({ name: "show_atlas", arguments: {} })) as Record<string, unknown>;
      const [snapshot] = await w.push(shown);
      const app = (w.source as unknown as { app: { callServerTool: unknown } }).app;
      let clock = 0;
      w.source.now = () => clock;
      app.callServerTool = async () => {
        clock += GATE_MS + 1;
        throw new Error("Tool call cancelled");
      };
      await expect(w.source.highlights(snapshot!.root)).rejects.toThrow("Tool call cancelled");
      expect(w.source.gated()).toBe(true);
    } finally {
      await w.close();
    }
  });
});
