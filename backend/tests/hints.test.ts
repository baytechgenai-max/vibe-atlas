import { describe, expect, test } from "bun:test";
import { createHintQueue, toolCallId } from "../../frontend/src/core/hints.ts";

interface TestHint {
  colorBy?: string;
  focus?: string;
  view?: string;
}

describe("createHintQueue", () => {
  test("parallel calls keep their own hints when taken in either order", () => {
    const queue = createHintQueue<TestHint>();
    queue.set("call-a", { colorBy: "churn" });
    queue.set("call-b", { colorBy: "age", focus: "src/api" });

    expect(queue.take("call-b")).toEqual({ colorBy: "age", focus: "src/api" });
    expect(queue.take("call-a")).toEqual({ colorBy: "churn" });
  });

  test("parallel hints also survive results that arrive in call order", () => {
    const queue = createHintQueue<TestHint>();
    queue.set("call-b", { view: "onboarding" });
    queue.set("call-a", { view: "review" });

    expect(queue.take("call-a")).toEqual({ view: "review" });
    expect(queue.take("call-b")).toEqual({ view: "onboarding" });
  });

  test("take removes the hint, so a later call cannot reuse it", () => {
    const queue = createHintQueue<TestHint>();
    queue.set("call-a", { focus: "backend/src" });

    expect(queue.take("call-a")).toEqual({ focus: "backend/src" });
    expect(queue.take("call-a")).toBeUndefined();
    expect(queue.size()).toBe(0);
  });

  test("take of an unknown id returns nothing without touching other hints", () => {
    const queue = createHintQueue<TestHint>();
    queue.set("call-a", { colorBy: "age" });

    expect(queue.take("call-z")).toBeUndefined();
    expect(queue.size()).toBe(1);
    expect(queue.take("call-a")).toEqual({ colorBy: "age" });
  });

  test("an absent id uses the fallback slot", () => {
    const queue = createHintQueue<TestHint>();
    queue.set(undefined, { view: "overview" });
    queue.set(null, { view: "review" }); // the slot holds only the latest hint

    expect(queue.size()).toBe(1);
    expect(queue.take(undefined)).toEqual({ view: "review" });
    expect(queue.size()).toBe(0);
    expect(queue.take(undefined)).toBeUndefined();
  });

  test("a keyed hit never touches the fallback slot, and an id-less take never takes a keyed hint", () => {
    const queue = createHintQueue<TestHint>();
    queue.set("call-a", { colorBy: "churn" });
    queue.set(undefined, { view: "overview" });

    expect(queue.take(undefined)).toEqual({ view: "overview" });
    expect(queue.take(undefined)).toBeUndefined();
    expect(queue.take("call-a")).toEqual({ colorBy: "churn" });
    expect(queue.size()).toBe(0);
  });

  test("a keyed miss falls back to the id-less slot once (host strips input ids, echoes result ids)", () => {
    const queue = createHintQueue<TestHint>();
    queue.set(undefined, { view: "review" });
    expect(queue.take("call-a")).toEqual({ view: "review" });
    expect(queue.take("call-b")).toBeUndefined();
    expect(queue.size()).toBe(0);
  });

  test("a keyed miss with an empty fallback slot leaves other keyed hints alone", () => {
    const queue = createHintQueue<TestHint>();
    queue.set("call-a", { colorBy: "age" });
    expect(queue.take("missing")).toBeUndefined();
    expect(queue.take("call-a")).toEqual({ colorBy: "age" });
  });

  test("the cap evicts the oldest keys", () => {
    const queue = createHintQueue<number>(2);
    queue.set("a", 1);
    queue.set("b", 2);
    queue.set("c", 3);

    expect(queue.size()).toBe(2);
    expect(queue.take("a")).toBeUndefined();
    expect(queue.take("b")).toBe(2);
    expect(queue.take("c")).toBe(3);
  });

  test("the default cap is 20 entries", () => {
    const queue = createHintQueue<number>();
    for (let i = 0; i < 21; i++) queue.set(`call-${i}`, i);

    expect(queue.size()).toBe(20);
    expect(queue.take("call-0")).toBeUndefined();
    expect(queue.take("call-1")).toBe(1);
    expect(queue.take("call-20")).toBe(20);
  });

  test("an overwrite replaces the hint without growing the queue", () => {
    const queue = createHintQueue<TestHint>(2);
    queue.set("call-a", { colorBy: "age" });
    queue.set("call-a", { colorBy: "churn" });

    expect(queue.size()).toBe(1);
    expect(queue.take("call-a")).toEqual({ colorBy: "churn" });
  });

  test("the fallback slot does not count against the keyed cap", () => {
    const queue = createHintQueue<TestHint>(1);
    queue.set("call-a", { colorBy: "age" });
    queue.set(undefined, { view: "review" });

    expect(queue.size()).toBe(2);
    expect(queue.take("call-a")).toEqual({ colorBy: "age" });
    expect(queue.take(undefined)).toEqual({ view: "review" });
  });

  test("numeric ids match their string form", () => {
    const queue = createHintQueue<TestHint>();
    queue.set(7, { view: "overview" });

    expect(queue.take("7")).toEqual({ view: "overview" });
  });
});

describe("toolCallId", () => {
  test("reads the id shapes hosts use", () => {
    expect(toolCallId({ toolCallId: "call-1" })).toBe("call-1");
    expect(toolCallId({ tool_call_id: "call-2" })).toBe("call-2");
    expect(toolCallId({ toolInfo: { id: "call-3" } })).toBe("call-3");
    expect(toolCallId({ _meta: { toolCallId: "call-4" } })).toBe("call-4");
    expect(toolCallId({ _meta: { toolInfo: { id: "call-5" } } })).toBe("call-5");
    // A toolInfo without an id must not hide an id that _meta does carry.
    expect(toolCallId({ toolInfo: { name: "show_atlas" }, _meta: { toolInfo: { id: "call-6" } } })).toBe("call-6");
  });

  test("a direct id wins over a nested one", () => {
    expect(toolCallId({ toolCallId: "direct", toolInfo: { id: "nested" } })).toBe("direct");
  });

  test("numeric JSON-RPC ids become strings", () => {
    expect(toolCallId({ toolInfo: { id: 42 } })).toBe("42");
  });

  test("missing, empty and non-scalar ids mean 'no id'", () => {
    expect(toolCallId(undefined)).toBeUndefined();
    expect(toolCallId(null)).toBeUndefined();
    expect(toolCallId("call-1")).toBeUndefined();
    expect(toolCallId({})).toBeUndefined();
    expect(toolCallId({ toolCallId: "" })).toBeUndefined();
    expect(toolCallId({ toolInfo: { id: { nested: true } } })).toBeUndefined();
  });
});
