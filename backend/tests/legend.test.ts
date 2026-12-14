/**
 * The legend's "+N more languages" counts languages in the files on screen, not the scanner's
 * whole language table. A TypeScript-only folder said "+32 more languages" (seen in a first-run
 * pass on a real repository, 2026-12-15).
 */
import { describe, expect, test } from "bun:test";
import { moreLanguages } from "../../frontend/src/components/legend.ts";
import { LANGUAGES } from "../src/languages.ts";

describe("legend: more languages", () => {
  test("a one-language folder leaves nothing out, whatever the size of the language table", () => {
    expect(LANGUAGES.length).toBeGreaterThan(7);
    expect(moreLanguages(new Map([[0, 4819]]), 1)).toBe(0);
  });

  test("counts only the present languages beyond the chips shown", () => {
    const present = new Map<number, number>();
    for (let i = 0; i < 10; i++) present.set(i, 100 - i);
    expect(moreLanguages(present, 7)).toBe(3);
    expect(moreLanguages(present, 10)).toBe(0);
  });
});
