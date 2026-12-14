/**
 * Temp-folder cleanup for tests.
 *
 * On Windows a folder can stay "busy" for a moment after the files in it were deleted or
 * replaced: a deleted file is only gone once every handle to it is closed, and the virus scanner
 * and the search indexer open new files briefly. `rmSync` then fails with EBUSY, ENOTEMPTY or
 * EPERM although nothing of ours holds the folder (run 49326888441: `count-cache.test.ts`, right
 * after a test that deleted and rewrote a file). Retry a few times before giving up.
 */
import fs from "node:fs";

const TRANSIENT = new Set(["EBUSY", "ENOTEMPTY", "EPERM"]);

export function removeTempDir(dir: string, attempts = 10): void {
  for (let attempt = 1; ; attempt++) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? "";
      if (!TRANSIENT.has(code) || attempt >= attempts) throw error;
      Bun.sleepSync(100 * attempt);
    }
  }
}
