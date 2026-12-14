/**
 * A stand-in `git` for the "shutdown during a scan" tests (`e2e.test.ts`): `git log` writes its
 * process id to `SLOW_GIT_PID_FILE` and hangs for 30 s, like a slow log on a large repository;
 * every other command runs the real git at `SLOW_GIT_REAL`.
 *
 * The tests compile it with `bun build --compile` into a `git` executable (`git.exe` on Windows),
 * because Windows only runs `.exe` / `.com` files found on PATH, never a shell script.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";

const args = process.argv.slice(2);
if (args.includes("log")) {
  fs.writeFileSync(process.env.SLOW_GIT_PID_FILE!, String(process.pid));
  await new Promise((resolve) => setTimeout(resolve, 30_000));
  process.exit(0);
}
const result = spawnSync(process.env.SLOW_GIT_REAL!, args, { stdio: "inherit" });
process.exit(result.status ?? 1);
