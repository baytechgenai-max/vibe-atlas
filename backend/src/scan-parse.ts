/**
 * The scanner's pure parts: counting lines, spotting binary files, and reading git's output. No
 * file system or process access, so they are tested on their own (`scanner.ts` re-exports them).
 */

/** Splits NUL-separated git output; null (git failed) gives an empty list. */
export function splitNul(out: string | null): string[] {
  return out ? out.split("\0").filter(Boolean) : [];
}

/** A `Buffer` view of `bytes` (no copy), for its native `indexOf`. */
function asBuffer(bytes: Uint8Array): Buffer {
  return Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length);
}

/**
 * Counts lines in a buffer; a final line without a newline still counts.
 *
 * Reads four bytes at a time (SWAR): line counting was the scan's largest CPU cost on large repos
 * (a byte loop over 185 MB on a 20k-file repo). On 27 MB of real source this takes 13.5 ms where
 * the byte loop took 33 ms on Node and 22 → 18 ms on Bun; `Buffer#indexOf` per line was as fast
 * on Node but twice as slow as the loop on Bun (see logs/2026-12-12-optimize.md).
 */
export function countLines(bytes: Uint8Array): number {
  const length = bytes.length;
  if (length === 0) return 0;
  let lines = 0;
  let i = 0;
  // Bytes before the first 4-byte boundary, so the word view below is aligned.
  for (const head = Math.min(length, (4 - (bytes.byteOffset & 3)) & 3); i < head; i++) if (bytes[i] === 10) lines++;
  const words = (length - i) >>> 2;
  if (words > 0) {
    const view = new Uint32Array(bytes.buffer, bytes.byteOffset + i, words);
    for (let k = 0; k < words; k++) {
      // XOR turns each "\n" byte into 0x00; `zero` then has the high bit of exactly those bytes
      // set (no carries cross bytes), and the multiply sums the four flags into the top byte.
      const x = view[k]! ^ 0x0a0a0a0a;
      const zero = ~(((x & 0x7f7f7f7f) + 0x7f7f7f7f) | x | 0x7f7f7f7f);
      if (zero !== 0) lines += Math.imul(zero >>> 7, 0x01010101) >>> 24;
    }
    i += words * 4;
  }
  for (; i < length; i++) if (bytes[i] === 10) lines++;
  return bytes[length - 1] === 10 ? lines : lines + 1;
}

/** A NUL byte in the first 8000 bytes marks the file as binary (git's own heuristic). */
export function looksBinary(bytes: Uint8Array): boolean {
  // One native `indexOf` (memchr) instead of a byte loop: 4-20x faster on Node and Bun.
  return asBuffer(bytes).subarray(0, 8000).indexOf(0) !== -1;
}

/** The `git log` arguments whose output {@link parseChurn} reads. */
export const CHURN_LOG_FORMAT = ["-z", "--name-only", "--format=%x00@@%at"] as const;

/**
 * Parses `git log -z --name-only --format=%x00@@%at` output into per-file change counts and the
 * most recent commit time per file.
 *
 * `-z` because line output quotes any path holding a newline, tab, `"` or `\` (even with
 * `core.quotepath=off`), and a quoted path never matched its tile, so it showed no churn. With
 * `-z` every token is a raw path, and the `%x00` in the format makes each commit header follow an
 * empty token. A path is never empty, so a file named `@@123` cannot pass for a header. Git puts
 * one newline between a header and its first path; that one newline (or CRLF from a wrapper) is
 * dropped, and a path that itself starts with a newline keeps its own.
 */
export function parseChurn(log: string): { churn: Map<string, number>; last: Map<string, number>; commits: number } {
  const churn = new Map<string, number>();
  const last = new Map<string, number>();
  let commits = 0;
  let at = 0;
  let afterHeader = false;
  const tokens = log.split("\0");
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (token === "") {
      const header = tokens[i + 1];
      if (header === undefined || !header.startsWith("@@")) continue; // trailing terminator
      at = Number(header.slice(2).trim()) || 0;
      commits++;
      afterHeader = true;
      i++;
      continue;
    }
    const file = afterHeader ? token.replace(/^\r?\n/, "") : token;
    afterHeader = false;
    if (file.length === 0) continue;
    churn.set(file, (churn.get(file) ?? 0) + 1);
    if (!last.has(file)) last.set(file, at); // log is newest first
  }
  return { churn, last, commits };
}

/** Parses `git status --porcelain -z` into the set of changed paths (repo-root relative). */
export function parseStatus(status: string): Set<string> {
  const dirty = new Set<string>();
  const parts = status.split("\0");
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i]!;
    if (entry.length < 4) continue;
    const code = entry.slice(0, 2);
    dirty.add(entry.slice(3));
    if (code.includes("R") || code.includes("C")) i++; // next token is the rename source
  }
  return dirty;
}
