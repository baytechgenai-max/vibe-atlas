import { describe, expect, test } from "bun:test";
import { resolveTheme } from "../../frontend/src/core/theme.ts";

describe("resolveTheme", () => {
  test("explicit choices ignore the environment", () => {
    expect(resolveTheme("light", "dark", false)).toBe("light");
    expect(resolveTheme("dark", "light", true)).toBe("dark");
  });

  test("auto prefers the host theme over the operating system", () => {
    expect(resolveTheme("auto", "dark", true)).toBe("dark");
    expect(resolveTheme("auto", "light", false)).toBe("light");
  });

  test("auto falls back to prefers-color-scheme", () => {
    expect(resolveTheme("auto", null, true)).toBe("light");
    expect(resolveTheme("auto", undefined, false)).toBe("dark");
  });

  test("invalid host values are ignored", () => {
    expect(resolveTheme("auto", "sepia" as never, true)).toBe("light");
  });
});
