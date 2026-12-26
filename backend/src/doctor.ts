/**
 * `vibe-atlas doctor`: is my setup healthy?
 *
 * For every agent `setup --write` writes a config for (`WRITE_AGENTS`, in that table's order), read
 * the file(s) setup's table names for it (the same `setupConfigChoices` `agents` uses) and say:
 * - `ok`: a config file exists, parses, has a `vibe-atlas` entry, and the command/path it starts
 *   exists (an npx line is fine: it installs what it names);
 * - `missing config`: none of that agent's config files exists;
 * - `entry missing`: a config file exists and parses, but holds no `vibe-atlas` entry;
 * - `broken entry`: a config file does not parse (invalid JSON / TOML / YAML), its entry is not a
 *   stdio server, or the command/path it starts does not exist.
 *
 * It also checks the data folder Vibe Atlas would read (the folder given, else the current one)
 * exists. Read-only: it never writes a config or makes a folder.
 *
 * Privacy: config paths and the missing path the entry names are shown with the home folder written
 * `~`; no config content, prompt or session is printed.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setupConfigChoices, type SetupTargetChoice } from "./agent-list.ts";
import { setupInput } from "./setup.ts";
import { AGENT_NAMES, ConfigError, planTargetEntry, readTargetEntry, WRITE_AGENTS, type EntryLaunch, type Target, type WriteAgent } from "./setup-write.ts";
import { YamlError } from "./setup-yaml.ts";

export type DoctorState = "ok" | "missing-config" | "entry-missing" | "broken-entry";

/** What the state column prints. */
export const DOCTOR_STATE_TEXT: Record<DoctorState, string> = {
  ok: "ok",
  "missing-config": "missing config",
  "entry-missing": "entry missing",
  "broken-entry": "broken entry",
};

export interface DoctorAgent {
  agent: WriteAgent;
  label: string;
  /** The config file checked (or the one setup would write when missing), home written `~`. */
  config: string;
  state: DoctorState;
  /** Why the entry is broken (or what is missing), one line; null when ok. */
  detail: string | null;
  /** The command that writes the entry; null when ok. */
  fix: string | null;
}

export interface DoctorReport {
  /** True when every agent is ok and the data folder exists. */
  ok: boolean;
  /** How many things need fixing: agents not ok, plus the data folder when it is missing. */
  issues: number;
  agents: DoctorAgent[];
}

export interface DoctorOptions {
  home?: string;
  env?: Record<string, string | undefined>;
  /** The data folder Vibe Atlas would read (default: the current directory). */
  project?: string;
  /** The running script path an entry would name (default: this module). */
  script?: string;
}

/** A path with the home folder written `~` (raw or resolved, so a symlinked home such as macOS's /var still matches). */
export function showHome(file: string, home: string): string {
  const trim = (p: string) => p.replace(/[\\/]+$/, "");
  const windows = (p: string) => /^[A-Za-z]:[\\/]/.test(p) || p.startsWith("\\\\");
  // Shown with forward slashes on every platform (Windows path.join gives backslashes), so the
  // table and the fix lines read the same in a bug report from any OS.
  const shown = (p: string) => (windows(p) || process.platform === "win32" ? p.replace(/\\/g, "/") : p.split(path.sep).join("/"));
  const homes = new Set([trim(windows(home) ? home : path.resolve(home))]);
  try {
    homes.add(trim(fs.realpathSync(home)));
  } catch {
    // the home folder is gone: the raw path is all there is
  }
  const files = new Set([file]);
  try {
    files.add(fs.realpathSync(file));
  } catch {
    // a missing path (or one not made yet): compare it as written
  }
  // Windows paths compare without case (and with either slash), as Windows does.
  const win = windows(file) || windows(home) || process.platform === "win32";
  const same = (p: string) => (win ? shown(p).toLowerCase() : p);
  for (const h of homes) {
    for (const f of files) {
      const key = same(f);
      const keyHome = same(h);
      if (key === keyHome) return "~";
      if (key.startsWith(`${keyHome}/`)) return `~/${shown(f).slice(shown(h).length + 1)}`;
    }
  }
  return shown(file);
}

function looksLikePath(value: string): boolean {
  if (value === "" || value.startsWith("-")) return false;
  return value.startsWith("/") || value === "~" || value.startsWith("~/") || value.startsWith("~\\") || value.startsWith("./") || value.startsWith("../") || /^[A-Za-z]:[\\/]/.test(value) || value.startsWith("\\\\");
}

function expandHome(value: string, home: string): string {
  if (value === "~") return home;
  // Either slash splits it, so `~\a\b` resolves on any host (Windows path.join handles both too).
  if (value.startsWith("~/") || value.startsWith("~\\")) return path.join(home, ...value.slice(2).split(/[/\\]+/).filter(Boolean));
  return value;
}

function baseName(file: string): string {
  return file.replace(/\\/g, "/").split("/").pop()!.toLowerCase();
}

/** Whether the command and arguments start something that exists; null when fine. */
function launchProblem(launch: EntryLaunch, home: string, folder: string): string | null {
  const commandBase = baseName(launch.command);
  // An npx line installs (or finds in its cache) what it names: nothing local to check.
  if (commandBase === "npx" || commandBase === "npx.cmd" || commandBase === "npx.ps1") return null;
  if ((commandBase === "cmd" || commandBase === "cmd.exe") && launch.args[0]?.toLowerCase() === "/c" && /^npx(\.cmd)?$/i.test(launch.args[1] ?? "")) return null;
  const check = (value: string, what: "command" | "path"): string | null => {
    const expanded = expandHome(value, home);
    const absolute = path.isAbsolute(expanded) || /^[A-Za-z]:[\\/]/.test(expanded);
    const resolved = absolute ? expanded : path.resolve(folder, expanded);
    if (!fs.existsSync(resolved)) return `${what} ${showHome(value, home)} does not exist`;
    return null;
  };
  if (looksLikePath(launch.command)) {
    const problem = check(launch.command, "command");
    if (problem !== null) return problem;
  }
  for (const arg of launch.args) {
    if (!looksLikePath(arg)) continue;
    const problem = check(arg, "path");
    if (problem !== null) return problem;
  }
  return null;
}

interface CandidateResult {
  choice: SetupTargetChoice;
  file: string;
  state: DoctorState;
  detail: string | null;
}

/** setup --write edits jcode's and Codewhale's servers under `mcpServers` when the file uses that alias. */
function withAliasKey(t: Target, text: string): Target {
  if (t.agent !== "codewhale" && t.agent !== "jcode") return t;
  try {
    const parsed = JSON.parse(text) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const obj = parsed as Record<string, unknown>;
      if (!Object.prototype.hasOwnProperty.call(obj, "servers") && Object.prototype.hasOwnProperty.call(obj, "mcpServers")) return { ...t, key: "mcpServers" };
    }
  } catch {
    // planJson reports malformed JSON.
  }
  return t;
}

function isConfigError(error: unknown): error is Error {
  return error instanceof ConfigError || error instanceof YamlError;
}

function checkCandidate(choice: SetupTargetChoice, home: string, folder: string): CandidateResult {
  const file = choice.target.file;
  const result = (state: DoctorState, detail: string | null = null): CandidateResult => ({ choice, file, state, detail });
  let text: string;
  try {
    if (!fs.statSync(file).isFile()) return result("broken-entry", "the config path is not a file");
    text = fs.readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return result("missing-config");
    return result("broken-entry", `cannot read it: ${(error as Error).message}`);
  }
  // An empty file has no entry yet; setup --write fills it in (the planners treat it as blank).
  if (text.trim() === "") return result("entry-missing");
  const t = withAliasKey(choice.target, text);
  let launch: EntryLaunch | null;
  try {
    // The planner setup --write uses: validates the file and rejects forms it cannot edit.
    const edit = planTargetEntry(t, text);
    launch = readTargetEntry(t, text);
    if (launch === null) {
      if (edit.status === "same" || edit.status === "update") return result("broken-entry", "the vibe-atlas entry could not be read");
      return result("entry-missing");
    }
  } catch (error) {
    if (isConfigError(error)) return result("broken-entry", error.message);
    throw error;
  }
  const problem = launchProblem(launch, home, folder);
  if (problem !== null) return result("broken-entry", problem);
  return result("ok");
}

function fixCommand(agent: WriteAgent, flags: string[]): string {
  return ["vibe-atlas", "setup", "--write", agent, ...flags, "--yes"].join(" ");
}

/** Checks every agent's setup config and the data folder; never writes anything. */
export function buildDoctorReport(options: DoctorOptions = {}): DoctorReport {
  const env = options.env ?? process.env;
  const home = options.home ?? os.homedir();
  const folder = path.resolve(options.project ?? process.cwd());
  const input = setupInput(options.script ?? fileURLToPath(import.meta.url), folder, env);
  let folderExists = false;
  try {
    folderExists = fs.statSync(folder).isDirectory();
  } catch {
    folderExists = false;
  }
  const agents: DoctorAgent[] = [];
  for (const agent of WRITE_AGENTS) {
    const choices = setupConfigChoices(agent, input, { home, env });
    const results = choices.map((choice) => checkCandidate(choice, home, folder));
    // A working entry in any of the agent's files is enough; otherwise report the worst one found.
    const chosen = results.find((r) => r.state === "ok") ?? results.find((r) => r.state === "broken-entry") ?? results.find((r) => r.state === "entry-missing") ?? results[0];
    if (!chosen) {
      agents.push({ agent, label: AGENT_NAMES[agent], config: "none", state: "ok", detail: null, fix: null });
      continue;
    }
    const state = chosen.state;
    agents.push({
      agent,
      label: AGENT_NAMES[agent],
      config: showHome(chosen.file, home),
      state,
      detail: chosen.detail,
      fix: state === "ok" ? null : fixCommand(agent, chosen.choice.flags),
    });
  }
  const issues = agents.filter((a) => a.state !== "ok").length + (folderExists ? 0 : 1);
  return { ok: issues === 0, issues, agents };
}

/** The report as an aligned table (`agent`, `config`, `state`, `fix`) and a summary line. */
export function doctorText(report: DoctorReport, folder: { path: string; exists: boolean }): string {
  const okCount = report.agents.filter((a) => a.state === "ok").length;
  const out: string[] = [];
  out.push(`Data folder: ${folder.path} (${folder.exists ? "exists" : "missing"}).`);
  out.push(`Setup check: ${okCount} ok, ${report.issues} to fix.`);
  out.push("");
  const header = ["agent", "config", "state", "fix"];
  const cells = report.agents.map((a) => [a.label, a.config, DOCTOR_STATE_TEXT[a.state], a.fix ?? ""]);
  const widths = header.map((h, c) => Math.max(h.length, ...cells.map((row) => row[c]!.length)));
  const fmt = (row: string[]) => row.map((cell, c) => (c === row.length - 1 ? cell : cell.padEnd(widths[c]!))).join("  ").trimEnd();
  out.push(`  ${fmt(header)}`);
  for (const row of cells) out.push(`  ${fmt(row)}`);
  const broken = report.agents.filter((a) => a.detail !== null);
  if (broken.length > 0) {
    out.push("");
    out.push("What is wrong:");
    for (const a of broken) out.push(`  ${a.label}: ${a.config}: ${a.detail}`);
  }
  out.push("");
  out.push("config = the file setup --write edits (or would write), home written ~; state = ok, missing config, entry missing or broken entry.");
  out.push("fix = run it to write the entry (then restart the agent); broken JSON/TOML/YAML must be fixed or moved aside first.");
  out.push("Aider has no MCP client: setup writes nothing for it, so it is not checked.");
  return out.join("\n");
}
