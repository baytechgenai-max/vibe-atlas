/**
 * `infra/app-check.calls.json` is what `check:app` (mcp-app-check) calls each UI tool with. The
 * checker ignores an entry for a tool that does not exist and falls back to arguments it makes
 * up, so a renamed tool or a stale argument would quietly stop testing the real call. This holds
 * the file to the server: every UI tool has an entry, every entry is a UI tool, and each call
 * succeeds on this repository (the checker runs from the repository root).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import fs from "node:fs";
import path from "node:path";
import { createServer } from "../src/server.ts";
import { AtlasStore } from "../src/store.ts";

const repoRoot = path.resolve(import.meta.dir, "..", "..");
const calls = JSON.parse(fs.readFileSync(path.join(repoRoot, "infra", "app-check.calls.json"), "utf8")) as Record<string, Record<string, unknown>>;

let client: Client;
let server: ReturnType<typeof createServer>;

beforeAll(async () => {
  const store = await AtlasStore.create(repoRoot, { cacheMs: 60_000 });
  server = createServer({ store, loadUi: async () => "<!doctype html><html></html>" });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  client = new Client({ name: "app-check-calls-test", version: "0.0.0" });
  await client.connect(clientSide);
}, 60_000);

afterAll(async () => {
  await client?.close();
  await server?.close();
});

describe("infra/app-check.calls.json", () => {
  test("names exactly the tools with a UI", async () => {
    const { tools } = await client.listTools();
    const uiTools = tools.filter((t) => (t._meta as { ui?: { resourceUri?: string } } | undefined)?.ui?.resourceUri).map((t) => t.name);
    expect(uiTools.length).toBeGreaterThan(0);
    expect(Object.keys(calls).sort()).toEqual(uiTools.sort());
  });

  test("each call succeeds", async () => {
    for (const [name, args] of Object.entries(calls)) {
      const result = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text?: string }[] };
      expect({ name, isError: result.isError ?? false, text: result.isError ? result.content[0]?.text : undefined }).toEqual({
        name,
        isError: false,
        text: undefined,
      });
    }
  }, 60_000);
});
