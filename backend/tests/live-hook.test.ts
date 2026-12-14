/**
 * The hook script and the server must agree on where a companion leaves its address, and the
 * server must not leave its token in a folder someone else controls.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { removeHookState, stateDir, stateFileFor, writeHookState } from "../src/live-hook.ts";
// @ts-expect-error: a plain .mjs script with no type declarations
import * as hook from "../../code/claude-hook/vibe-atlas-hook.mjs";

let tmp: string;

beforeAll(() => {
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-live-hook-")));
});

afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe("hook state", () => {
  test("the script and the server name the same file for a root", () => {
    for (const root of ["/repo", "/Users/x/My Project", "C:\\work\\app", "/ünïcode/路径"]) {
      expect(hook.stateFileFor(root, "/s")).toBe(stateFileFor(root, "/s"));
    }
    const env = { VIBE_ATLAS_STATE_DIR: "/custom" };
    expect(hook.stateDir(env)).toBe(stateDir(env));
    expect(hook.stateDir({})).toBe(stateDir({}));
  });

  test("written 0600 in a 0700 folder; the hook finds it from a file deep inside the root", () => {
    const dir = path.join(tmp, "state");
    const root = path.join(tmp, "project");
    const file = writeHookState({ port: 4321, token: "tok", root, pid: process.pid }, dir)!;
    expect(file).toBe(stateFileFor(root, dir));
    expect(fs.statSync(dir).mode & 0o777).toBe(0o700);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(hook.findState(path.join(root, "src", "deep", "x.ts"), dir)).toMatchObject({ port: 4321, token: "tok", root });
    expect(hook.findState(path.join(tmp, "elsewhere", "x.ts"), dir)).toBeNull();
    removeHookState(file);
    expect(fs.existsSync(file)).toBe(false);
  });

  test("a folder others can write to is refused, and another process's file is left alone", () => {
    const loose = path.join(tmp, "loose");
    fs.mkdirSync(loose, { mode: 0o777 });
    fs.chmodSync(loose, 0o777);
    expect(writeHookState({ port: 1, token: "t", root: "/r", pid: process.pid }, loose)).toBeNull();
    const dir = path.join(tmp, "state2");
    const file = writeHookState({ port: 1, token: "t", root: "/r", pid: process.pid + 1 }, dir)!;
    removeHookState(file); // not ours: kept
    expect(fs.existsSync(file)).toBe(true);
  });
});
