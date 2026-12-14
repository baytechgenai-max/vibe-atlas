/**
 * Symlink capability probe for tests.
 *
 * Creating a symlink on Windows needs Developer Mode or an elevated shell; a default CI runner
 * refuses with EPERM. Tests that need a symlink ask {@link canSymlink} instead of checking the OS,
 * so they run wherever links work (every POSIX system, and Windows with the privilege) and are
 * reported as skipped where they do not.
 *
 * Strictness: only EPERM counts as "not supported". Any other error is a real failure and throws.
 * Set `VIBE_ATLAS_REQUIRE_SYMLINKS=1` (the POSIX CI jobs do) to turn a refused probe into a
 * failure too, so a POSIX runner can never skip these tests silently.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

function probe(): boolean {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-symlink-probe-"));
  try {
    const target = path.join(dir, "target.txt");
    fs.writeFileSync(target, "probe\n");
    fs.symlinkSync(target, path.join(dir, "link.txt"));
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EPERM") throw error;
    if (process.env.VIBE_ATLAS_REQUIRE_SYMLINKS === "1") {
      throw new Error("VIBE_ATLAS_REQUIRE_SYMLINKS=1, but this system refused to create a symlink (EPERM).");
    }
    return false;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** True when this process can create symlinks. Probed once, when the module loads. */
export const canSymlink: boolean = probe();

if (!canSymlink) {
  console.warn("[tests] symlink creation is not permitted here (EPERM); symlink tests are skipped.");
}
