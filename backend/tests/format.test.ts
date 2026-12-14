import { expect, test } from "bun:test";
import { ago, bytes, div, num } from "../../frontend/src/core/format.ts";

/** Unix milliseconds used as "now" in the age tests (2023-11-14T22:13:20Z). */
const NOW_MS = 1_700_000_000_000;
const NOW_S = NOW_MS / 1000;

test("num groups thousands with commas", () => {
  expect(num(0)).toBe("0");
  expect(num(999)).toBe("999");
  expect(num(1000)).toBe("1,000");
  expect(num(1_234_567)).toBe("1,234,567");
  expect(num(-9_876_543)).toBe("-9,876,543");
});

test("num leaves fractional values alone instead of rounding them", () => {
  expect(num(1234.5678)).toBe((1234.5678).toLocaleString("en-US"));
  expect(num(0.5)).toBe("0.5");
  expect(num(-0.5)).toBe("-0.5");
  expect(num(12.345)).toBe((12.345).toLocaleString("en-US"));
});

test("num passes non-finite numbers through the locale formatter", () => {
  expect(num(Number.NaN)).toBe(Number.NaN.toLocaleString("en-US"));
  expect(num(Number.POSITIVE_INFINITY)).toBe(Number.POSITIVE_INFINITY.toLocaleString("en-US"));
});

test("bytes switches units at the KiB and MiB boundaries", () => {
  expect(bytes(0)).toBe("0 B");
  expect(bytes(1)).toBe("1 B");
  expect(bytes(1023)).toBe("1023 B");
  expect(bytes(1024)).toBe("1.0 KB");
  expect(bytes(1536)).toBe("1.5 KB");
  expect(bytes(1024 * 1024 - 1)).toBe("1024.0 KB");
  expect(bytes(1024 * 1024)).toBe("1.0 MB");
  expect(bytes(1024 * 1024 * 5)).toBe("5.0 MB");
});

test("bytes keeps exactly one decimal for KB and MB", () => {
  expect(bytes(9 * 1024)).toBe("9.0 KB");
  expect(bytes(1024 * 1024 * 1.5)).toBe("1.5 MB");
  expect(bytes(1024 * 1024 * 1024 * 2)).toBe("2048.0 MB");
});

test("ago buckets recent timestamps into Today and Yesterday", () => {
  expect(ago(NOW_S, NOW_MS)).toBe("Today");
  expect(ago(NOW_S - 23 * 3600 - 59 * 60, NOW_MS)).toBe("Today");
  expect(ago(NOW_S - 24 * 3600, NOW_MS)).toBe("Yesterday");
  expect(ago(NOW_S - 47 * 3600, NOW_MS)).toBe("Yesterday");
  expect(ago(NOW_S - 48 * 3600, NOW_MS)).toBe("2 days ago");
});

test("ago treats future timestamps as Today", () => {
  expect(ago(NOW_S + 1, NOW_MS)).toBe("Today");
  expect(ago(NOW_S + 86400 * 30, NOW_MS)).toBe("Today");
});

test("ago switches from days to months at 60 days and rounds months", () => {
  expect(ago(NOW_S - 59 * 86400, NOW_MS)).toBe("59 days ago");
  expect(ago(NOW_S - 60 * 86400, NOW_MS)).toBe("2 months ago");
  expect(ago(NOW_S - 89 * 86400, NOW_MS)).toBe("3 months ago");
  expect(ago(NOW_S - 729 * 86400, NOW_MS)).toBe("24 months ago");
});

test("ago switches from months to years at 730 days and rounds years", () => {
  expect(ago(NOW_S - 730 * 86400, NOW_MS)).toBe("2 years ago");
  expect(ago(NOW_S - 3650 * 86400, NOW_MS)).toBe("10 years ago");
});

test("div creates a div carrying the class and text", () => {
  type FakeElement = { tag: string; className: string; textContent: string | null };
  const created: FakeElement[] = [];
  const fakeDocument = {
    createElement: (tag: string): FakeElement => {
      const element: FakeElement = { tag, className: "", textContent: null };
      created.push(element);
      return element;
    },
  };
  const previous = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { value: fakeDocument, configurable: true, writable: true });
  try {
    const node = div("path", "src/a.ts") as unknown as FakeElement;
    expect(created).toHaveLength(1);
    expect(node.tag).toBe("div");
    expect(node.className).toBe("path");
    expect(node.textContent).toBe("src/a.ts");
  } finally {
    if (previous) Object.defineProperty(globalThis, "document", previous);
    else Reflect.deleteProperty(globalThis, "document");
  }
});
