/**
 * A stand-in `git` built as if with `--prefix=<prefix>` (`churn-cache.test.ts`, "a system config
 * created where none existed"): it runs the real git with `GIT_CONFIG_SYSTEM` pointing at
 * `<prefix>/etc/gitconfig`, a variable set inside this program only, so the test process does not
 * see it. Both paths are compiled in (`bun build --compile --define`), and it is a compiled program
 * rather than a shell script because Windows only runs `.exe` / `.com` files found on PATH.
 */
import { spawnSync } from "node:child_process";

declare const STAND_IN_REAL_GIT: string;
declare const STAND_IN_CONFIG_SYSTEM: string;

const result = spawnSync(STAND_IN_REAL_GIT, process.argv.slice(2), {
  stdio: "inherit",
  env: { ...process.env, GIT_CONFIG_SYSTEM: STAND_IN_CONFIG_SYSTEM },
});
process.exit(result.status ?? 1);
