/**
 * Command-line parsing, kept separate from the process so every branch is testable.
 */
import { parseSince } from "./session-recap.ts";

export interface CliOptions {
  command: "serve" | "scan" | "open" | "recap" | "sessions" | "timeline" | "search" | "stats" | "heatmap" | "files" | "file-history" | "commands" | "overlaps" | "export" | "digest" | "report" | "weekly" | "compare" | "compare-sessions" | "compare-folders" | "compare-agents" | "agent-report" | "agents" | "projects" | "doctor" | "setup" | "import";
  /** `recap`: which session (`latest`, its number in `sessions`, an id or id prefix, or a transcript path). `export`: the same, or undefined for the folder's activity overview. */
  session?: string;
  /** `compare <A> <B>`: the two sessions to compare (numbers from `sessions`, ids, id prefixes or transcript paths). */
  compare?: [string, string];
  /** `compare-sessions <A> <B>`: the two sessions to compare by id (anywhere on this machine, or in `--folder`). */
  compareSessions?: [string, string];
  /** `compare-folders <A> <B>`: the two folders to compare (relative or absolute paths; `~` is the home folder). */
  compareFolders?: [string, string];
  /** `compare-agents <A> <B>`: the two agents to compare (agent ids or names from AGENT_LABELS). */
  compareAgents?: [string, string];
  /** `agent-report <agent>`: the one agent to report on (an agent id or name from AGENT_LABELS). */
  agentReport?: string;
  /** `search`: the word or words to look for. */
  query?: string;
  /** `file-history <path>`: the file path, basename or directory prefix to look up. */
  filePath?: string;
  /** `search` / `compare` / `compare-sessions` / `file-history` `--folder <dir>`: the folder whose sessions to read (default: the newest sessions of every agent on this machine for search, every folder on this machine for compare-sessions, the current folder for compare and file-history). `compare-folders`: the folder relative <A> and <B> resolve against (default: the current folder). */
  folder?: string;
  /** `sessions --all`: every row (a very large `--limit`). */
  all?: boolean;
  /** `recap --export <file>`: also write the recap as one self-contained HTML file (`.md`: GitHub Markdown). */
  exportFile?: string;
  /** `export --html <file>` / `digest --html <file>` / `report --html <file>` / `search --html <file>` / `timeline --html <file>` / `weekly --html <file>` / `compare-sessions --html <file>` / `import --html <file>`: write the document as one self-contained HTML file (inline CSS, no scripts, loads nothing). */
  htmlFile?: string;
  /** `export --md <file>` / `digest --md <file>` / `report --md <file>` / `search --md <file>` / `timeline --md <file>` / `weekly --md <file>` / `compare-sessions --md <file>` / `import --md <file>`: write the document as Markdown (for export, compare-sessions and import, Markdown to stdout is the default). */
  mdFile?: string;
  /** `import <file.json>`: a saved JSON export to read back — a session comparison (`compare-sessions --json`, `compare --json`) or an export document (`export --json`) — and write again as Markdown or HTML. */
  importFile?: string;
  /** `recap --markdown`: print the review as GitHub Markdown (for a pull request) instead of the text recap. */
  markdown?: boolean;
  /** `sessions --prompts`: show each session's first prompt (masked, shortened). Off by default. */
  prompts?: boolean;
  /** `sessions --csv`: print the sessions table as RFC 4180 CSV (id, agent, title, started, ended, prompts, files, commands) instead of the table: for a spreadsheet or a script. */
  csv?: boolean;
  /** `sessions --limit <n>` / `--all` (Infinity): how many rows; `search`: how many hits; `files` / `commands` / `projects` / `agent-report`: how many rows (files, programs, folders; top files, commands and risky commands). */
  limit?: number;
  /** `timeline` / `stats` / `heatmap` / `files` / `commands` / `digest` / `report` / `weekly` / `overlaps` / `compare-folders` / `compare-agents` / `agent-report` / `projects` `--days <n>`: only sessions that were running in the last N days (default for `digest` and `weekly`: 7; for `heatmap`, `report`, `overlaps`, `compare-folders`, `commands`, `compare-agents` and `projects`: 30; for `agent-report`: all time). */
  days?: number;
  /** `overlaps --min-agents <n>`: only files touched by at least N different agents (2-10, default 2). */
  minAgents?: number;
  /** `recap --agent`: whose transcripts to read (default: the newest of Claude Code's, Codex's, Cursor's, Gemini CLI's, OpenCode's, MiMo Code's, Copilot CLI's, Cline's, Roo Code's, Kilo Code's, Aider's, Zed's, Continue's, VS Code Copilot Chat's, Goose's, Qwen Code's, Kimi CLI's, Crush's, OpenHands's and Codewhale's, oh-my-pi's, Forge's, pi's, Janus's and FreeHand's). */
  agent?: "claude-code" | "codex" | "open-interpreter" | "cursor" | "gemini" | "opencode" | "mimocode" | "copilot" | "cline" | "roo" | "kilo" | "aider" | "zed" | "continue" | "vscode" | "goose" | "qwen" | "kimi" | "crush" | "openhands" | "codewhale" | "omp" | "forge" | "pi" | "janus" | "reasonix" | "freehand" | "deepcode" | "vibe" | "amazon-q" | "codebuff" | "jcode" | "qoder" | "qodercn" | "droid" | "devin";
  /** `setup --write <agent>` / `--remove <agent>`: change that agent's config (`setup-write.ts`). */
  setupWrite?: { action: "write" | "remove"; agent: "claude-code" | "codex" | "open-interpreter" | "cursor" | "gemini" | "opencode" | "mimocode" | "copilot" | "cline" | "roo" | "kilo" | "zed" | "continue" | "goose" | "qwen" | "kimi" | "crush" | "openhands" | "codewhale" | "omp" | "forge" | "pi" | "janus" | "reasonix" | "freehand" | "deepcode" | "vibe" | "amazon-q" | "codebuff" | "jcode" | "qoder" | "qodercn" | "droid" | "devin" | "claude-desktop" | "vscode" | "aider" };
  /** `setup --write cline --editor code`: Cline 3.x's file in that editor's storage (`shared`: the 4.x file); default: found by looking. `setup --write roo --global --editor cursor`: Roo Code's file in that editor's storage. */
  editor?: "shared" | "code" | "insiders" | "vscodium" | "cursor" | "windsurf";
  /** `setup --write vscode --vscode-file root`: the project's `.mcp.json` instead of `.vscode/mcp.json` (default `vscode`). */
  vscodeFile?: "vscode" | "root";
  /** `setup --write --yes`: write without asking. */
  yes?: boolean;
  /** `setup --write cursor --global`: `~/.cursor/mcp.json` instead of the project's file (opencode: the global opencode.json; mimocode: `$MIMOCODE_HOME/config/mimocode.json` or ~/.config/mimocode/mimocode.json; zed: Zed's own settings.json; continue: ~/.continue/mcpServers/vibe-atlas.yaml; roo: mcp_settings.json in the editor's storage; kilo: ~/.config/kilo/kilo.json; vscode: print `code --add-mcp`). */
  global?: boolean;
  /** `recap --open`: also serve the map with the session's edits marked. */
  openMap: boolean;
  /** `recap --git`: recap from git (uncommitted work, plus commits since `since`) for any agent. */
  git?: boolean;
  /** `recap --since <when>`: a duration (90m, 2h, 1d) or a date; implies --git. */
  since?: string;
  /** `recap --base <ref>`: a pull request's commits, base to head (`git-range.ts`); implies --git. */
  base?: string;
  /** `recap --head <ref>` with --base (default HEAD). */
  head?: string;
  dir?: string;
  http: boolean;
  json: boolean;
  port: number;
  /**
   * `--http` only: browser origins allowed to call `/mcp` cross-origin (exact `scheme://host:port`).
   * Empty by default: no web page can read the server's replies.
   */
  allowOrigins: string[];
  /** `--http` only: bearer token required on `/mcp`. One is generated when an origin is allowed. */
  token?: string;
  root: string;
  allowAnyPath: boolean;
  companion: boolean;
  companionPort?: number;
  snapshotInResult: boolean;
  /** Leave out the view's own tools (`atlas_data`, `file_preview`) for hosts that offer every tool to the model. */
  noAppTools: boolean;
  /**
   * Live mode: pulse files as they change on disk. Resolved per command: on for `open`, off for
   * the MCP server unless asked for (`--live`, `$VIBE_ATLAS_LIVE=1`); `--no-live` turns it off
   * everywhere. The last flag given wins.
   */
  live: boolean;
  maxFiles?: number;
  churnDays?: number;
  help: boolean;
  version: boolean;
}

export const HELP = `Vibe Atlas — watch your AI agent work on a live map of your codebase.

Usage:
  vibe-atlas [--stdio]            run as an MCP server over stdio (default)
  vibe-atlas --http [--port N]    run as an MCP server over Streamable HTTP on 127.0.0.1
                                  (default port 3001)
  vibe-atlas scan [dir] [--json]  print a summary of a directory and exit
  vibe-atlas open [dir]           serve the interactive map to your browser (default dir: the
                                  current directory); prints a private link, Ctrl+C stops it
  vibe-atlas recap [dir]          what the last Claude Code, Codex, Open Interpreter, Cursor, Gemini CLI, OpenCode, MiMo Code, Copilot CLI,
                                  Cline, Roo Code, Kilo Code, Aider, Zed, Continue, VS Code Copilot Chat, Goose, Qwen Code, Kimi CLI, Crush, OpenHands, Codewhale, oh-my-pi, Forge, pi, Janus, Reasonix, FreeHand, Deep Code CLI, Mistral Vibe, Amazon Q CLI, Codebuff, jcode, Qoder CLI, Qoder CLI CN, Factory Droid CLI or Devin CLI session in a folder did, and a checklist before you trust it: did the last test run pass after
                                  the last code edit, did tests change or get weakened, sensitive
                                  files, risky commands; then files edited and created, lines,
                                  files its shell commands changed (from git), edits outside the
                                  folder (--agent claude|codex|open-interpreter|cursor|gemini|opencode|mimocode|copilot|cline|roo|kilo|aider|zed|continue|vscode|goose|qwen|kimi|crush|openhands|codewhale|omp|forge|pi|janus|reasonix|freehand|deepcode|vibe|amazon-q|codebuff|jcode|qoder|qodercn|droid|devin, --session <id|file>, --json,
                                  --open to mark them on the map). Run in a subfolder, it uses the
                                  nearest folder above that has sessions; with none, it names the
                                  folders of the newest sessions on this machine
  vibe-atlas sessions [dir]       the Claude Code, Codex, Open Interpreter, Cursor, Gemini CLI, OpenCode, MiMo Code, Copilot CLI, Cline, Roo Code, Kilo Code, Aider, Zed, Continue, VS Code Copilot Chat, Goose, Qwen Code, Kimi CLI, Crush, OpenHands, Codewhale, oh-my-pi, Forge, pi, Janus, Reasonix, FreeHand, Deep Code CLI, Mistral Vibe, Amazon Q CLI, Codebuff, jcode, Qoder CLI, Qoder CLI CN, Factory Droid CLI and Devin CLI sessions
                                  recorded for a folder, newest first: when, how long, files edited and new, files changed by
                                  commands, flags, and the agent's own title (it may paraphrase
                                  your prompt; the prompt itself only with --prompts); --limit <n>
                                  (default 20) or --all, --json,
                                  --csv (the table as RFC 4180 CSV for a spreadsheet: id, agent,
                                  title, started, ended, prompts, files, commands; times in UTC,
                                  quotes doubled, CRLF line ends; never prompt text or command
                                  lines), --agent claude|codex|open-interpreter|cursor|gemini|opencode|mimocode|copilot|cline|roo|kilo|aider|zed|continue|vscode|goose|qwen|kimi|crush|openhands|codewhale|omp|forge|pi|janus|reasonix|freehand|deepcode|vibe|amazon-q|codebuff|jcode|qoder|qodercn|droid|devin, --open to browse them on the map
  vibe-atlas timeline [dir]       every agent session recorded for a folder as a day-by-day activity
                                  timeline, oldest first: time range, agent, title, prompts, files
                                  changed, commands, and a marker when a session overlapped another
                                  agent's session (--days N, --agent ..., --json, --html <file>,
                                  --md <file>). --html writes one self-contained HTML file (inline
                                  CSS, no scripts, loads nothing, print-friendly) with each day's
                                  sessions table (time, agent, prompts, files changed, commands,
                                  overlap, title) and the files touched that day; --md writes
                                  Markdown; --json prints the same data (one of the three)
  vibe-atlas search <query> [--folder <dir>]
                                  find a word across the agent sessions recorded for a folder, or
                                  (default) the newest sessions of every agent on this machine: each
                                  session's recorded prompt (its first, the one --prompts shows),
                                  the file paths its edits changed, and its command lines. A word
                                  is a case-insensitive substring; words separated by spaces must
                                  all appear. Secrets are masked; never reasoning, tool outputs or
                                  file bodies. Hits are ranked by matches, then newest: session
                                  id, agent, title and time, kind (prompt | file | command), the
                                  matching text with a short snippet, and how many matches.
                                  --limit <n> (default 20), --json, --agent <name>, --folder <dir>,
                                  --html <file> or --md <file> to save the ranked results as one
                                  file to share (query, folder, period and one row per hit with
                                  agent, session, time, title and the masked matching snippet;
                                  --html is one self-contained page: inline CSS, no scripts, loads
                                  nothing; the home folder is written ~); --json still prints the
                                  same data (one of --html, --md and --json)
  vibe-atlas stats [dir]          per-agent activity totals for a folder: sessions, prompts, files
                                  changed, commands, active days, first and last activity and
                                  average session length, with a totals line and the busiest agent
                                  (--days N, --agent ..., --json)
  vibe-atlas heatmap [dir]        when your agents work: sessions recorded for a folder over a
                                  period (default the last 30 days), counted once at each
                                  session's local start time by weekday (Mon-Sun) and hour of day
                                  (00-23, local time): a 7x24 grid with a scale legend (· for 0,
                                  then four shades by quartile of the busiest cell), totals per
                                  weekday and hour, and the busiest hour and weekday (--days N,
                                  --agent ..., --json). Counts and times only; no prompts, titles,
                                  file paths or commands
  vibe-atlas files [dir]          the files agents edited most in a folder, across its sessions:
                                  edit count, sessions that touched each and the path, most edits
                                  first (ties: most recently edited first); --limit <n> (default
                                  20), --days N, --agent ..., --json. Paths and counts only; no
                                  prompts or command lines; the home folder written ~
  vibe-atlas file-history <path> [--folder <dir>] [--agent <name>] [--json]
                                  who touched a file, and when: every session across agents that
                                  edited it in the folder, read it (read only) or changed it by
                                  a shell command (from git), oldest first, with the session's
                                  time, agent, title and id, and its recorded prompt when it
                                  names the file (secrets masked). <path> matches a full path
                                  suffix, a basename (case-sensitive) or a directory prefix
                                  (files under it). --folder <dir> picks the folder (default:
                                  here), --agent <name> one agent's sessions, --json the
                                  structured data. Counts, times, titles and file paths only;
                                  home written ~
  vibe-atlas export [session-id|latest] [--folder <dir>] [--agent <name>] [--html <file>|--md <file>] [--json]
                                  write one file you can open: with a session (latest, a number
                                  from sessions, or an id prefix) that session's recap (what was
                                  touched, edits, files its commands changed, files worth a look,
                                  risky commands with secrets masked); with no session the folder's
                                  activity overview (sessions, agents, files, hotspots). Markdown
                                  to stdout by default, --md <file> for Markdown, --html <file> for
                                  one self-contained HTML file (inline CSS, no scripts, loads
                                  nothing, print-friendly), --json for the same data as JSON.
                                  Paths, counts, flags and times only: no prompts, titles, file
                                  contents or command lines; secrets masked; the home folder written ~
  vibe-atlas digest [dir]         what happened across agents in a period (default the last 7
                                  days), oldest first: each day's sessions (time range, agent,
                                  title, prompt count, files changed, commands) and the files
                                  touched that day, totals per agent for the period and the top
                                  files (--days N, --agent ..., --json, --html <file>, --md <file>).
                                  --html writes one self-contained HTML file (inline CSS, no
                                  scripts, loads nothing, print-friendly); --md writes Markdown;
                                  --json prints the same data (one of the three)
  vibe-atlas report [dir]         one activity report for a folder over a period (default the
                                  last 30 days): totals per agent, the day-by-day timeline
                                  (sessions per day, oldest first), the top files and the sessions
                                  list (time, agent, title, prompt count, files changed, commands).
                                  Markdown to stdout by default; --md <file> writes Markdown,
                                  --html <file> one self-contained HTML file (inline CSS, no
                                  scripts, loads nothing, print-friendly), --json the combined
                                  data; --days N and --agent ... filter it (one of --html, --md
                                  and --json). Counts, times, titles and file paths only: no
                                  prompts, file contents or command lines; secrets masked; the
                                  home folder written ~
  vibe-atlas weekly [dir]         this week at a glance (the last 7 days, or --days N): sessions
                                  per day, agents seen, files touched, the top commands and the
                                  week's highlights (busiest day, weekday and hour, busiest
                                  agent, top command and file, longest session); --days N,
                                  --agent ..., --json; --html <file> or --md <file> writes the
                                  summary as one self-contained page to open (inline CSS, no
                                  scripts, loads nothing, print-friendly) or as Markdown.
                                  Counts, times, file paths, program names and masked examples
                                  only: no prompts, titles, file contents or other command lines;
                                  secrets masked; the home folder written ~
  vibe-atlas overlaps [dir]       files two or more agents worked on in the same period (default
                                  the last 30 days): for each file touched by at least 2 different
                                  agents (--min-agents 2-10), the agents, each agent's session
                                  count and first/last touch time, and whether two agents'
                                  sessions that touched it overlapped in time or touched within
                                  the same hour (a hint they may have collided). Ranked by number
                                  of agents, then total sessions that touched it (--days N,
                                  --min-agents N, --json). Paths, agent names, counts and times
                                  only: no prompts, titles, file contents or command lines;
                                  secrets masked; the home folder written ~
  vibe-atlas compare <A> <B> [--folder <dir>] [--json]
                                  compare two sessions of a folder side by side (numbers from
                                  'vibe-atlas sessions', ids or id prefixes): agent, title, time
                                  range, prompt count, files edited, files changed by commands,
                                  commands run and risky commands (masked), then the files and
                                  commands only one has, the prompt count difference and whether
                                  one can continue the other (same agent and folder). Paths,
                                  counts and masked commands only; never prompt text or outputs
  vibe-atlas compare-sessions <A> <B> [--folder <dir>] [--json]
                                  compare two sessions side by side by id, anywhere on this
                                  machine (or in --folder <dir>): each session's agent, title,
                                  time range, prompt count, files edited, files changed by
                                  commands, commands run and risky commands (masked), then the
                                  differences and where the two overlap (files edited in both,
                                  files changed by commands in both, commands both ran and the
                                  time both were running). <A> and <B> are session ids (or id
                                  prefixes of 4+ characters); sessions from different agents or
                                  folders can be compared. With --folder, sessions come from
                                  that folder and numbers from 'vibe-atlas sessions' and paths
                                  work as in compare. --md <file> writes the comparison as
                                  Markdown and --html <file> as one self-contained HTML file
                                  (inline CSS, no scripts, loads nothing); both render the same
                                  object --json prints. An unknown id is an error; the same id
                                  twice shows no differences. Paths, counts and masked commands
                                  only; never prompt text or outputs
  vibe-atlas import <file.json> [--md <file>|--html <file>] [--json]
                                  read a saved JSON export back — a session comparison
                                  (compare-sessions --json or compare --json) or an export
                                  document (export --json, one session or the folder's activity
                                  overview) — check it, and write it again as Markdown (printed
                                  by default, or --md <file>) or as one self-contained HTML file
                                  (--html <file>); --json prints the checked JSON again. It
                                  renders from the same object the export wrote, so the page
                                  holds exactly what the JSON holds; nothing is re-read from
                                  the machine. A bad file is an error naming the field
  vibe-atlas compare-folders <A> <B> [--days N] [--json]
                                  compare two folders' agent activity side by side over a period
                                  (default the last 30 days): for each folder its sessions,
                                  prompts, files edited, commands, active days and agents seen
                                  (with session counts), then the differences (A - B and which
                                  folder is larger) and the files edited in both folders (the
                                  shared files, with sessions in each). Folders can be relative or
                                  absolute (~ is the home folder); --folder <dir> resolves relative
                                  folders against it. A folder that does not exist is an error; a
                                  folder with no sessions in the period is shown as zeros.
                                  Counts, agent names and file paths only: no prompts, titles,
                                  command lines or file contents; secrets masked; home written ~
  vibe-atlas commands [folder] [--days N] [--agent A] [--limit N] [--json]
                                  the shell commands the agents ran most in a folder over a
                                  period (default the last 30 days), grouped by the command's
                                  first word (the program name, after leading NAME=value
                                  environment assignments): how many times each ran, how many
                                  sessions ran it, and one example command line (secrets masked;
                                  the home folder written ~). Ranked by count, then name;
                                  --limit <n> (1-100, default 20), --agent <name>, --days N,
                                  --json. Counts and one masked example per program; no prompts,
                                  titles or other commands' arguments
  vibe-atlas compare-agents <A> <B> [folder] [--days N] [--json]
                                  compare two agents' activity side by side in a folder over a
                                  period (default the last 30 days): for each agent its sessions,
                                  prompts, files edited, commands, active days, tool calls,
                                  average session length and top files, then the differences
                                  (A - B and which agent is larger) and the files edited by both
                                  agents (the shared files, with sessions in each). <A> and <B>
                                  are agent ids (claude-code, codex, gemini, ...) or names
                                  (Claude Code, Codex, ...); an unknown agent is an error listing
                                  the valid ones. [folder] defaults to the current folder (~ is the
                                  home folder); a folder or agent with no sessions in the period is
                                  shown as zeros. Counts, agent names and file paths only: no
                                  prompts, titles, command lines or file contents; secrets masked;
                                  home written ~
  vibe-atlas agent-report <agent> [folder] [--days N] [--limit N] [--json]
                                  one agent's habits in a folder (all time, or the last N days
                                  with --days): its sessions, active days, prompts, files
                                  edited (distinct), first and last activity, the files it tried
                                  and edited most, the shell commands it ran most (grouped by
                                  program, with one masked example each), and the risky commands
                                  it ran (masked, grouped by command and reason). <agent> is an
                                  agent id (claude-code, codex, ...) or a name (Claude Code,
                                  Codex, ...); an unknown agent is an error listing the valid
                                  ones. [folder] defaults to the current folder (~ is the home
                                  folder). --limit <n> (1-100, default 10) caps each of the top
                                  files, commands and risky commands lists; --json for scripts.
                                  Counts, times, file paths and masked command lines only: no
                                  prompts, titles or file contents; secrets masked; home written ~
  vibe-atlas agents [--json]      which agents Vibe Atlas reads are on this machine: every agent
                                  in a fixed order, how many sessions it recorded in any folder
                                  on this machine, the newest session's last write (or none), and
                                  whether setup --write has a vibe-atlas config entry for it (yes
                                  or no). Text: an aligned table with a total row; --json for
                                  scripts. Counts, times and labels only: no titles, prompts or
                                  file paths
  vibe-atlas projects [--days N] [--agent A] [--limit N] [--json]
                                  which folders your agents worked in, ranked: every folder with
                                  sessions on this machine over the last N days (default 30; no
                                  folder argument) with its sessions, prompts, files edited,
                                  commands, last activity (relative) and agents seen (with session
                                  counts), ranked by sessions then last activity. --agent <name>
                                  one agent's sessions, --limit <n> (1-100, default 20), --json
                                  for scripts. Counts, agent names and folder paths only: no
                                  prompts, titles, command lines or file contents; secrets masked;
                                  the home folder is written ~
  vibe-atlas doctor [dir] [--json]
                                  is my setup healthy? For every agent setup --write configures,
                                  checks the config file(s) setup would edit: does it exist, does
                                  it parse (JSON/TOML/YAML), has it a vibe-atlas entry, and does
                                  that entry point at something that exists (an npx line is fine).
                                  Reports ok, missing config, entry missing or broken entry with
                                  the file (home written ~) and the one-line setup --write
                                  command that fixes it, and checks the data folder it would read
                                  exists. Text: an aligned table and "N ok, M to fix"; --json:
                                  { ok, issues, agents }. Read-only: never writes a config
  vibe-atlas recap [dir] <n|id>   recap session number n from that list (or an id prefix)
  vibe-atlas recap --export <file.html|file.md>
                                  also write the recap and its replay as one HTML file to share,
                                  or (.md) the checklist and files as Markdown for a pull request:
                                  paths, counts, flags and times only, secrets masked
  vibe-atlas recap --markdown     print that Markdown instead (gh pr comment --body-file -)
  vibe-atlas recap --git [--since 2h]
                                  the same from git, for any agent (Windsurf, ...): uncommitted
                                  work, plus commits since --since (90m, 2h, 1d or a date)
  vibe-atlas recap --git --base <ref> [--head <ref>]
                                  a pull request's changes from git: the commits in head (default
                                  HEAD) that are not in base, as merging them into base would apply
                                  them (merges of base and squash-merged commits left out); with
                                  --markdown for the job summary or a comment
  vibe-atlas setup [dir]          print the lines that add Vibe Atlas to Claude Code, Codex, Open Interpreter, Cursor,
                                  Gemini CLI, OpenCode, MiMo Code, GitHub Copilot CLI, Cline, Roo Code, Kilo Code, Zed,
                                  Continue, Goose, Qwen Code, Kimi CLI, Crush, OpenHands, Codewhale, oh-my-pi, Forge, pi, Janus, Reasonix, FreeHand, Deep Code CLI, Mistral Vibe, Amazon Q CLI, Codebuff, jcode, Qoder CLI, Qoder CLI CN, Factory Droid CLI, Devin CLI, Claude Desktop and VS Code, with this machine's paths filled in
                                  (changes nothing)
  vibe-atlas setup --write <agent> [dir]
                                  add Vibe Atlas to one agent's config (claude-code, codex, open-interpreter, cursor,
                                  gemini, opencode, mimocode, copilot, cline, roo, kilo, zed, continue, goose, qwen, kimi, crush, openhands, codewhale, omp, forge, pi, janus, reasonix, freehand, deepcode, vibe, amazon-q, codebuff, jcode, qoder, qodercn, droid, devin, claude-desktop, vscode or aider (no MCP client: writes nothing and says so)): shows the change as a
                                  diff and asks first (--yes: do not ask), backs the file up,
                                  touches no other entry; run again to update it. cursor writes the
                                  project's .cursor/mcp.json, or ~/.cursor/mcp.json with --global;
                                  opencode, like cursor, writes the project's opencode.json, or
                                  ~/.config/opencode/opencode.json with --global; mimocode (MiMo
                                  Code) writes the project's mimocode.json (or the
                                  mimocode.jsonc / .mimocode/ file it has), or with
                                  --global ~/.config/mimocode/mimocode.json
                                  ($MIMOCODE_HOME/config); copilot
                                  (GitHub Copilot CLI) writes ~/.copilot/mcp-config.json
                                  ($COPILOT_HOME when set); cline writes cline_mcp_settings.json
                                  for the project [dir]: the file Cline 4.x reads (~/.cline/data/settings/,
                                  or $CLINE_MCP_SETTINGS_PATH, $CLINE_DATA_DIR, $CLINE_DIR), or, when
                                  only an older VS Code file exists, that one; --editor shared|code|
                                  insiders|vscodium|cursor|windsurf picks (code..windsurf: Cline 3.x's
                                  file in that editor's storage). Cline does not draw the map; its tools
                                  answer in text. roo (Roo Code) writes the project's .roo/mcp.json, or
                                  with --global mcp_settings.json in an editor's Roo storage
                                  (<VS Code user data>/User/globalStorage/rooveterinaryinc.roo-cline/
                                  settings/; --editor code|insiders|vscodium|cursor|windsurf picks, else
                                  the first that exists); kilo (Kilo Code) writes the project's
                                  kilo.json (or the .kilo/kilo.jsonc, kilo.jsonc... it has), or with
                                  --global ~/.config/kilo/kilo.json ($KILO_CONFIG_DIR,
                                  $XDG_CONFIG_HOME). Neither draws the map; their tools answer in
                                  text. zed writes the project's .zed/settings.json
                                  (context_servers; comments kept), or with --global Zed's
                                  settings.json (~/.config/zed/, %APPDATA%\\Zed\\); Zed does not draw
                                  the map either. continue writes Vibe Atlas's own block file,
                                  the project's .continue/mcpServers/vibe-atlas.yaml (nothing else is
                                  edited), or with --global ~/.continue/mcpServers/vibe-atlas.yaml
                                  ($CONTINUE_GLOBAL_DIR); Continue draws the map in its chat (agent
                                  mode; the cn command line reads config.yaml instead). goose
                                  adds a stdio entry under extensions: in Goose's config.yaml
                                  (~/.config/goose/, %APPDATA%\\Block\\goose\\config\\), comments kept;
                                  it edits only a plain block-style file and refuses flow-style or
                                  anchored YAML, and a missing file. Goose Desktop draws the map
                                  (MCP Apps); the Goose CLI answers in text. qwen
                                  (Qwen Code) adds mcpServers.vibe-atlas to ~/.qwen/settings.json
                                  ($QWEN_HOME when set), comments kept, for every project; its
                                  Web Shell (qwen serve, the desktop app) draws the map (MCP
                                  Apps); the qwen terminal answers in text. kimi
                                  (Kimi CLI) adds mcpServers.vibe-atlas to ~/.kimi/mcp.json
                                  ($KIMI_SHARE_DIR/mcp.json when set), for every project; no
                                  Kimi CLI front end draws MCP Apps, so it answers in text with
                                  the link to the map. crush
                                  (Crush) adds mcp.vibe-atlas to Crush's global crush.json
                                  (~/.config/crush/, $CRUSH_GLOBAL_CONFIG, $XDG_CONFIG_HOME), for
                                  every project; Crush is a terminal and draws no MCP Apps
                                  views, so it answers in text with the link to the map.
                                  open-interpreter (Open Interpreter) adds mcp_servers.vibe-atlas
                                  to its user config.toml (~/.openinterpreter/config.toml,
                                  $INTERPRETER_HOME/config.toml when set; $CODEX_HOME is
                                  ignored), as Codex's writer does, for every project. openhands (OpenHands CLI) adds mcpServers.vibe-atlas
                                  to ~/.openhands/mcp.json ($OPENHANDS_PERSISTENCE_DIR/mcp.json
                                  when set), for every project; neither the CLI nor Agent
                                  Canvas draws MCP Apps, so it answers in text with the link
                                  to the map (Agent Canvas's own settings.json is not edited). deepcode
                                  (Deep Code CLI) adds mcpServers.vibe-atlas to
                                  ~/.deepcode/settings.json (the file shared with the Deep Code
                                  VSCode extension; its "env" block and other settings are kept),
                                  for every project (it starts the server in its work folder); Deep
                                  Code is a terminal and draws no MCP Apps views, so it answers in
                                  text with the link to the map. codewhale
                                  (Codewhale) adds servers.vibe-atlas to ~/.codewhale/mcp.json
                                  ($CODEWHALE_HOME/mcp.json when set), for every project;
                                  Codewhale Desktop and codewhale web draw the map (MCP
                                  Apps), the terminal TUI answers in text with the link
                                  to the map. Its project .codewhale/mcp.json is loaded
                                  only after workspace trust and /mcp approve <digest>. forge
                                  (Forge) adds mcpServers.vibe-atlas to Forge's user MCP file,
                                  <base>/.mcp.json (~/.forge/.mcp.json, ~/forge/.mcp.json when
                                  that folder exists, $FORGE_CONFIG/.mcp.json when set), for
                                  every project (the project's own .mcp.json wins if it has
                                  one); Forge draws no MCP Apps views, so it answers in text
                                  with the link to the map. pi
                                  (pi coding agent) adds mcpServers.vibe-atlas to
                                  ~/.pi/agent/mcp.json ($PI_CODING_AGENT_DIR/mcp.json when
                                  set), for every project; pi reaches MCP servers through
                                  codemode by default and draws no MCP Apps views (ui://
                                  resources are left out), so it answers in text with the
                                  link to the map. janus
                                  (Janus) adds mcpServers.vibe-atlas to ~/.janus/agent/mcp.json
                                  ($JANUS_CODING_AGENT_DIR/mcp.json when set; $JANUS_HOME/agent
                                  when JANUS_HOME is set), for every project; Janus reaches MCP
                                  servers through codemode by default and draws no MCP Apps
                                  views (ui:// resources are left out), so it answers in text
                                  with the link to the map. reasonix
                                  (DeepSeek Reasonix) adds a [[plugins]] stdio entry for
                                  vibe-atlas to ~/.reasonix/config.toml ($REASONIX_HOME), for
                                  every project; it reads a project's reasonix.toml or .mcp.json
                                  too and draws no MCP Apps views, so it answers in text with
                                  the link to the map. freehand
                                  (FreeHand) adds mcp_servers.vibe-atlas to
                                  ~/.freehand/config.json ($FREEHAND_HOME/config.json when
                                  set), for every project; it draws no MCP Apps views, so it
                                  answers in text with the link to the map. vibe
                                  (Mistral Vibe) adds a [[mcp_servers]] stdio entry for
                                  vibe-atlas to ~/.vibe/config.toml ($VIBE_HOME/config.toml),
                                  comments and other keys kept, for every project; the Vibe CLI
                                  draws no MCP Apps views, so it answers in text with the link
                                  to the map. amazon-q (Amazon Q CLI) adds mcpServers.vibe-atlas to
                                  ~/.aws/amazonq/mcp.json, for every project; it is a terminal
                                  and draws no MCP Apps views, so it answers in text with the
                                  link to the map. codebuff
                                  (Codebuff / Freebuff) adds mcpServers.vibe-atlas to ~/.agents/mcp.json
                                  (Codebuff's user MCP file, never behind the project trust gate), for
                                  every project; it starts the server in its project folder. Codebuff
                                  does not draw MCP Apps views, so it answers in text with the link to
                                  the map. jcode adds servers.vibe-atlas to ~/.jcode/mcp.json ($JCODE_HOME/mcp.json when set), for every project (it starts the server in the folder it runs in), with the "mcpServers" spelling edited there when that is the spelling the file already uses; jcode draws MCP Apps (ui:// applets) in its app, so the map can draw there. qoder (Qoder CLI) adds mcpServers.vibe-atlas to ~/.qoder/settings.json ($QODER_CONFIG_DIR/settings.json when set; $QODER_CLI_HOME/.qoder/settings.json when QODER_CLI_HOME is set), for every project (it starts the server in the folder it runs in); Qoder CLI draws no MCP Apps views, so it answers in text with the link to the map. qodercn (Qoder CLI CN) adds mcpServers.vibe-atlas to ~/.qoder-cn/settings.json ($QODERCN_CONFIG_DIR/settings.json when set; $QODERCN_CLI_HOME/.qoder-cn/settings.json when QODERCN_CLI_HOME is set), for every project (it starts the server in the folder it runs in); Qoder CLI CN draws no MCP Apps views, so it answers in text with the link to the map. droid (Factory Droid CLI) adds mcpServers.vibe-atlas to ~/.factory/mcp.json ($FACTORY_HOME_OVERRIDE/.factory/mcp.json when set), for every project (it starts the server in the folder it runs in), with JSONC comments and trailing commas kept; a project's .factory/mcp.json entry of the same name wins there; Factory Droid draws no MCP Apps views, so it answers in text with the link to the map. devin (Devin CLI) adds mcpServers.vibe-atlas to ~/.config/devin/mcp_config.json ($XDG_CONFIG_HOME/devin/mcp_config.json when set; %APPDATA%\\devin\\mcp_config.json on Windows), for every project (it starts the server in the folder devin runs in), with the entry's transport "stdio" as the "devin mcp add" command writes it; a project's .devin/mcp_config.json or .devin/mcp_config.local.json entry of the same name wins there; Devin CLI draws no MCP Apps views, so it answers in text with the link to the map. mimocode (MiMo Code) writes the project's mimocode.json (or the
                                  mimocode.jsonc / .mimocode/ file it has), or with --global
                                  ~/.config/mimocode/mimocode.json ($MIMOCODE_HOME/config), with the
                                  "mcp" key and JSONC kept; MiMo Code does not draw MCP Apps views, so
                                  it answers in text with the link to the map. vscode
                                  writes the project's .vscode/mcp.json (--global prints VS Code's
                                  own code --add-mcp line instead; --vscode-file root writes the
                                  project's .mcp.json, the file VS Code's docs now point to);
                                  claude-desktop writes claude_desktop_config.json for the
                                  project [dir]; aider is named too but has no MCP client (its
                                  own source has no MCP support), so it writes nothing and says
                                  so, pointing at recap --agent aider
  vibe-atlas setup --remove <agent> [dir]
                                  take it out again, the same way
  vibe-atlas help                 show this help

Options:
  --root <dir>           workspace root; file access is limited to it (default: current directory,
                         or $VIBE_ATLAS_ROOT)
  --allow-any-path       allow mapping directories outside the workspace root
  --no-companion         do not start the local browser view alongside the MCP server
  --companion-port <n>   preferred port for the local browser view (default 4319)
  --snapshot-in-result   also send the full map in structuredContent, for hosts that strip _meta
                         (off by default: hosts that show structuredContent to the model pay for
                         the whole file list; or $VIBE_ATLAS_SNAPSHOT_IN_RESULT=1)
  --no-app-tools         leave out the map view's own tools (atlas_data, file_preview), for hosts
                         that render no MCP App views and offer every tool to the model, such as
                         core DeepSeek Harness (or $VIBE_ATLAS_NO_APP_TOOLS=1)
  --live                 live mode for the MCP server too: files pulse on the map as they change
                         on disk, whichever agent changes them (on by default for open;
                         or $VIBE_ATLAS_LIVE=1)
  --no-live              turn live mode off, for open too (or $VIBE_ATLAS_LIVE=0)
  --allow-origin <url>   --http only: let a browser page on this origin (e.g. http://127.0.0.1:4320)
                         call the server; repeat for more (or $VIBE_ATLAS_ALLOW_ORIGIN, comma-
                         separated). Default: no origin, so no web page can read the replies.
                         Allowing one turns the token on
  --token <secret>       --http only: require "Authorization: Bearer <secret>" on /mcp (or
                         $VIBE_ATLAS_TOKEN; at least 16 characters). Generated and printed when
                         an origin is allowed and none is given
  --max-files <n>        largest number of files drawn (default 4000)
  --churn-days <n>       days of git history counted as churn (default 90)
  -h, --help             show this help
  -v, --version          show the version
`;

/** Thrown for invalid usage; the entry point prints it and exits with status 2. */
export class UsageError extends Error {}

/** Shortest `--token` accepted: a guessable token on a local port is no protection. */
export const MIN_TOKEN_LENGTH = 16;

/**
 * Normalizes one `--allow-origin` value to `scheme://host[:port]`. Only exact http(s) origins:
 * `*` and `null` would open the server to any page (or any sandboxed frame), so they are refused.
 */
export function normalizeOrigin(value: string): string {
  const fail = (why: string) =>
    new UsageError(`--allow-origin ${JSON.stringify(value)}: ${why} Give an exact origin such as http://127.0.0.1:4320.`);
  if (value === "*" || value.toLowerCase() === "null") throw fail("wildcards and null are not allowed.");
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw fail("not a URL.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw fail("only http and https origins are allowed.");
  if (url.username || url.password || url.search || url.hash || (url.pathname !== "/" && url.pathname !== "")) {
    throw fail("an origin has no path, query or credentials.");
  }
  return url.origin;
}

const COUNT_FLAGS = new Set(["--port", "--companion-port", "--max-files", "--churn-days"]);

/** Highest TCP port number; anything above it cannot be listened on. */
const MAX_PORT = 65_535;

/**
 * Parses a whole-number flag value: decimal digits only (no sign, decimal point, exponent, hex or
 * spaces), within `[min, max]` and a safe integer. Undefined when it is not one.
 */
function wholeNumber(value: string | undefined, min: number, max: number): number | undefined {
  if (value === undefined || !/^\d+$/.test(value)) return undefined;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= min && parsed <= max ? parsed : undefined;
}

/**
 * Parses argv (without the node and script entries).
 * @param argv - command-line arguments.
 * @param env - environment for defaults; `VIBE_ATLAS_ROOT`, `PORT`, and the boolean toggles are read.
 * @returns validated options. `help` and `version` short-circuit the caller, which exits 0.
 */
export function parseArgs(argv: string[], env: Record<string, string | undefined> = {}): CliOptions {
  const options: CliOptions = {
    command: "serve",
    http: false,
    json: false,
    port: Number(env.PORT) > 0 ? Number(env.PORT) : 3001,
    allowOrigins: [],
    root: env.VIBE_ATLAS_ROOT || process.cwd(),
    allowAnyPath: env.VIBE_ATLAS_ALLOW_ANY_PATH === "1",
    companion: env.VIBE_ATLAS_NO_COMPANION !== "1",
    snapshotInResult: env.VIBE_ATLAS_SNAPSHOT_IN_RESULT === "1",
    noAppTools: env.VIBE_ATLAS_NO_APP_TOOLS === "1",
    openMap: false,
    live: false,
    help: false,
    version: false,
  };
  const count = (flag: string, value: string | undefined): number => {
    const isPort = flag === "--port" || flag === "--companion-port";
    const parsed = wholeNumber(value, 0, isPort ? MAX_PORT : 4_294_967_295);
    if (parsed === undefined) {
      throw new UsageError(isPort ? `${flag} needs a whole number from 0 to ${MAX_PORT}.` : `${flag} needs a non-negative whole number.`);
    }
    return parsed;
  };
  const positional: string[] = [];
  // Flags win over the environment; the environment is read only when no flag is given.
  const flagOrigins: string[] = [];
  let flagToken: string | undefined;
  let flagLimit = false;
  let live: boolean | undefined = env.VIBE_ATLAS_LIVE === "1" ? true : env.VIBE_ATLAS_LIVE === "0" ? false : undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--") {
      // Everything after `--` is a positional argument, even when it starts with a dash
      // (`search -- -flag`, `file-history -- -notes.ts`).
      positional.push(...argv.slice(i + 1));
      break;
    }
    if (arg === "-h" || arg === "--help") {
      options.help = true;
      return options;
    }
    if (arg === "-v" || arg === "--version") {
      options.version = true;
      return options;
    }
    if (COUNT_FLAGS.has(arg)) {
      const value = count(arg, argv[++i]);
      if (arg === "--port") options.port = value;
      else if (arg === "--companion-port") options.companionPort = value;
      else if (arg === "--max-files") options.maxFiles = value;
      else options.churnDays = value;
      continue;
    }
    switch (arg) {
      case "--stdio": options.http = false; break;
      case "--http": options.http = true; break;
      case "--json": options.json = true; break;
      case "--csv": options.csv = true; break;
      case "--allow-any-path": options.allowAnyPath = true; break;
      case "--no-companion": options.companion = false; break;
      case "--snapshot-in-result": options.snapshotInResult = true; break;
      case "--no-app-tools": options.noAppTools = true; break;
      case "--live": live = true; break;
      case "--open": options.openMap = true; break;
      case "--prompts": options.prompts = true; break;
      case "--all": options.limit = Infinity; options.all = true; break;
      case "--limit": {
        const parsed = wholeNumber(argv[++i], 1, Number.MAX_SAFE_INTEGER);
        if (parsed === undefined) throw new UsageError("--limit needs a whole number (1 or more).");
        options.limit = parsed;
        flagLimit = true;
        break;
      }
      case "--export": {
        const value = argv[++i];
        if (!value || value.startsWith("--")) throw new UsageError("--export needs a file name, such as recap.html.");
        options.exportFile = value;
        break;
      }
      case "--html":
      case "--md": {
        const value = argv[++i];
        const command = positional[0] ?? argv[0];
        const example = command === "digest" ? "digest" : command === "report" ? "report" : command === "search" ? "search" : command === "timeline" ? "timeline" : command === "weekly" ? "weekly" : command === "compare-sessions" ? "compare-sessions" : command === "import" ? "import" : "export";
        if (!value || value.startsWith("--")) throw new UsageError(`${arg} needs a file name, such as ${example}.${arg === "--html" ? "html" : "md"}.`);
        if (arg === "--html") options.htmlFile = value;
        else options.mdFile = value;
        break;
      }
      case "--days": {
        const parsed = wholeNumber(argv[++i], 1, 36500);
        if (parsed === undefined) throw new UsageError("--days needs a whole number of days (1 or more).");
        options.days = parsed;
        break;
      }
      case "--min-agents": {
        const parsed = wholeNumber(argv[++i], 2, 10);
        if (parsed === undefined) throw new UsageError("--min-agents needs a whole number from 2 to 10.");
        options.minAgents = parsed;
        break;
      }
      case "--markdown": options.markdown = true; break;
      case "--folder": {
        const value = argv[++i];
        if (!value || value.startsWith("--")) throw new UsageError("--folder needs a directory, such as --folder .");
        options.folder = value;
        break;
      }
      case "--git": options.git = true; break;
      case "--since": {
        const value = argv[++i];
        if (!value || value.startsWith("--")) throw new UsageError("--since needs a duration (90m, 2h, 1d) or a date.");
        // Same grammar as the recap itself (parseSince); a bad date is a usage error up front,
        // not a runtime failure after the folder was read.
        try {
          parseSince(value);
        } catch (error) {
          throw new UsageError((error as Error).message);
        }
        options.since = value;
        options.git = true;
        break;
      }
      case "--base":
      case "--head": {
        const value = argv[++i];
        if (!value || value.startsWith("-")) throw new UsageError(`${arg} needs a commit or branch, such as origin/main.`);
        if (arg === "--base") options.base = value;
        else options.head = value;
        options.git = true;
        break;
      }
      case "--agent": {
        const value = argv[++i];
        if (value === "claude" || value === "claude-code") options.agent = "claude-code";
        else if (value === "codex") options.agent = "codex";
        else if (value === "open-interpreter") options.agent = "open-interpreter";
        else if (value === "cursor") options.agent = "cursor";
        else if (value === "gemini") options.agent = "gemini";
        else if (value === "opencode") options.agent = "opencode";
        else if (value === "mimocode" || value === "mimo") options.agent = "mimocode";
        else if (value === "copilot") options.agent = "copilot";
        else if (value === "cline") options.agent = "cline";
        else if (value === "roo") options.agent = "roo";
        else if (value === "kilo") options.agent = "kilo";
        else if (value === "aider") options.agent = "aider";
        else if (value === "zed") options.agent = "zed";
        else if (value === "continue") options.agent = "continue";
        else if (value === "goose") options.agent = "goose";
        else if (value === "qwen") options.agent = "qwen";
        else if (value === "kimi") options.agent = "kimi";
        else if (value === "crush") options.agent = "crush";
        else if (value === "openhands") options.agent = "openhands";
        else if (value === "deepcode") options.agent = "deepcode";
        else if (value === "codewhale") options.agent = "codewhale";
        else if (value === "omp") options.agent = "omp";
        else if (value === "forge") options.agent = "forge";
        else if (value === "pi") options.agent = "pi";
        else if (value === "janus") options.agent = "janus";
        else if (value === "reasonix") options.agent = "reasonix";
        else if (value === "freehand") options.agent = "freehand";
        else if (value === "vibe") options.agent = "vibe";
        else if (value === "amazon-q") options.agent = "amazon-q";
        else if (value === "codebuff") options.agent = "codebuff";
        else if (value === "jcode") options.agent = "jcode";
        else if (value === "qoder") options.agent = "qoder";
        else if (value === "qodercn") options.agent = "qodercn";
        else if (value === "droid") options.agent = "droid";
        else if (value === "devin") options.agent = "devin";
        else if (value === "vscode") options.agent = "vscode";
        else throw new UsageError("--agent needs claude, codex, open-interpreter, cursor, gemini, opencode, mimocode, copilot, cline, roo, kilo, aider, zed, continue, vscode, goose, qwen, kimi, crush, openhands, codewhale, omp, forge, pi, janus, reasonix, freehand, deepcode, vibe, amazon-q, codebuff, jcode, qoder, qodercn, droid or devin.");
        break;
      }
      case "--write":
      case "--remove": {
        const value = argv[++i];
        const agent = value === "claude" ? "claude-code" : value;
        if (agent !== "claude-code" && agent !== "codex" && agent !== "open-interpreter" && agent !== "cursor" && agent !== "gemini" && agent !== "opencode" && agent !== "mimocode" && agent !== "copilot" && agent !== "cline" && agent !== "roo" && agent !== "kilo" && agent !== "zed" && agent !== "continue" && agent !== "goose" && agent !== "qwen" && agent !== "kimi" && agent !== "crush" && agent !== "openhands" && agent !== "codewhale" && agent !== "omp" && agent !== "forge" && agent !== "pi" && agent !== "janus" && agent !== "reasonix" && agent !== "freehand" && agent !== "deepcode" && agent !== "vibe" && agent !== "amazon-q" && agent !== "codebuff" && agent !== "jcode" && agent !== "qoder" && agent !== "qodercn" && agent !== "droid" && agent !== "devin" && agent !== "claude-desktop" && agent !== "vscode" && agent !== "aider") {
          const agents = "claude-code, codex, open-interpreter, cursor, gemini, opencode, mimocode, copilot, cline, roo, kilo, zed, continue, goose, qwen, kimi, crush, openhands, codewhale, omp, forge, pi, janus, reasonix, freehand, deepcode, vibe, amazon-q, codebuff, jcode, qoder, qodercn, droid, devin, claude-desktop, vscode or aider (aider has no MCP client, so it writes nothing)";
          throw new UsageError(value === undefined || value.startsWith("-") ? `${arg} needs an agent: ${agents}.` : `${arg}: unknown agent "${value}". The agents: ${agents}.`);
        }
        if (options.setupWrite) throw new UsageError("give one of --write and --remove, once.");
        options.setupWrite = { action: arg === "--write" ? "write" : "remove", agent };
        break;
      }
      case "--yes":
      case "-y": options.yes = true; break;
      case "--global": options.global = true; break;
      case "--editor": {
        const value = argv[++i];
        if (value !== "shared" && value !== "code" && value !== "insiders" && value !== "vscodium" && value !== "cursor" && value !== "windsurf") {
          throw new UsageError("--editor needs shared (the file Cline 4.x, its CLI and JetBrains share), code, insiders, vscodium, cursor or windsurf (Cline 3.x's file in that editor).");
        }
        options.editor = value;
        break;
      }
      case "--vscode-file": {
        const value = argv[++i];
        if (value !== "root" && value !== "vscode") throw new UsageError("--vscode-file needs root (the project's .mcp.json) or vscode (.vscode/mcp.json, the default).");
        options.vscodeFile = value;
        break;
      }
      case "--session": {
        const value = argv[++i];
        if (!value || value.startsWith("--")) throw new UsageError("--session needs a session id, an id prefix, latest, or a .jsonl path (a Cline, Roo Code or Kilo Code task or session: its folder, api_conversation_history.json or <id>.messages.json; Aider: its .aider.chat.history.md; Zed: its threads.db, the newest thread; VS Code Copilot Chat: its chatSessions/<id>.jsonl or .json; Goose: its sessions.db, the newest session; Crush: its crush.db, the newest session; Codewhale: its saved session .json; Forge: its .forge.db, the newest conversation; pi: its session .jsonl; Janus: its session .jsonl; Reasonix: its session .jsonl (the checkpoint, or beside a .events.jsonl / .jsonl.meta); Mistral Vibe: its messages.jsonl or session folder; Amazon Q: its data.sqlite3; Codebuff: its chat folder or chat-messages.json; jcode: its session .json or .journal.jsonl; Qoder CLI: its session .jsonl under ~/.qoder/projects; Qoder CLI CN: its session .jsonl under ~/.qoder-cn/projects; Factory Droid CLI: its session .jsonl under ~/.factory/sessions).");
        options.session = value;
        break;
      }
      case "--no-live": live = false; break;
      case "--allow-origin": {
        const value = argv[++i];
        if (!value || value.startsWith("--")) throw new UsageError("--allow-origin needs an origin, such as http://127.0.0.1:4320.");
        flagOrigins.push(normalizeOrigin(value));
        break;
      }
      case "--token": {
        const value = argv[++i];
        if (value === undefined || value.startsWith("--")) throw new UsageError("--token needs a value.");
        flagToken = value;
        break;
      }
      case "--root": {
        const value = argv[++i];
        if (!value || value.startsWith("--")) throw new UsageError("--root needs a directory.");
        options.root = value;
        break;
      }
      default:
        if (arg.startsWith("-")) throw new UsageError(`unknown option ${arg}.`);
        positional.push(arg);
    }
  }

  const command = positional[0];
  if (command === "help") {
    // `vibe-atlas help` is what many people type first; treat it as --help, not as an error.
    options.help = true;
    return options;
  }
  if (command === "recap") {
    // `recap [dir] [n|id]`: a number of 1-3 digits picks a session from `vibe-atlas sessions`
    // (write ./3 for a folder named 3); a second argument is always the session.
    options.command = command;
    const rest = positional.slice(1);
    if (rest.length > 2) throw new UsageError(`unexpected argument ${rest[2]}.`);
    const picked = rest.length === 2 ? rest[1] : rest.length === 1 && /^[1-9]\d{0,2}$/.test(rest[0]!) ? rest[0] : undefined;
    if (picked !== undefined) {
      if (options.session !== undefined) throw new UsageError("give the session once: as an argument or with --session.");
      options.session = picked;
    }
    options.dir = rest.length === 2 || picked === undefined ? rest[0] : undefined;
  } else if (command === "export") {
    // `export [session-id|latest] [--folder <dir>]`: the folder comes from --folder (default: here);
    // with no session, the folder's activity overview.
    options.command = command;
    const rest = positional.slice(1);
    if (rest.length > 1) throw new UsageError(`unexpected argument ${rest[1]}.`);
    if (rest[0] !== undefined) {
      if (options.session !== undefined) throw new UsageError("give the session once: as an argument or with --session.");
      options.session = rest[0];
    }
    options.dir = options.folder;
  } else if (command === "scan" || command === "open" || command === "sessions" || command === "timeline" || command === "stats" || command === "heatmap" || command === "files" || command === "commands" || command === "digest" || command === "report" || command === "weekly" || command === "overlaps" || command === "setup") {
    options.command = command;
    options.dir = positional[1];
    if (positional.length > 2) throw new UsageError(`unexpected argument ${positional[2]}.`);
  } else if (command === "agents") {
    options.command = command;
    if (positional.length > 1) throw new UsageError(`unexpected argument ${positional[1]}.`);
  } else if (command === "projects") {
    // `projects [--days N] [--agent A] [--limit N] [--json]`: every folder on this machine, no folder argument.
    options.command = command;
    if (positional.length > 1) throw new UsageError(`unexpected argument ${positional[1]}.`);
  } else if (command === "doctor") {
    // `doctor [dir] [--json]`: the data folder checked (default: the current directory).
    options.command = command;
    options.dir = positional[1];
    if (positional.length > 2) throw new UsageError(`unexpected argument ${positional[2]}.`);
  } else if (command === "file-history") {
    // `file-history <path> [--folder <dir>]`: one file path, basename or directory prefix.
    options.command = command;
    const rest = positional.slice(1);
    if (rest.length === 0 || rest[0]!.trim() === "") throw new UsageError("file-history needs a file path: vibe-atlas file-history <path> [--folder <dir>] [--agent <name>] [--json].");
    if (rest.length > 1) throw new UsageError(`unexpected argument ${rest[1]}.`);
    options.filePath = rest[0]!;
    options.dir = options.folder;
  } else if (command === "search") {
    options.command = command;
    const rest = positional.slice(1);
    if (rest.length === 0) throw new UsageError("search needs a word to look for: vibe-atlas search <query> [--folder <dir>] [--agent <name>] [--limit <n>] [--html <file>|--md <file>] [--json].");
    if (rest.length > 1) throw new UsageError(`unexpected argument ${rest[1]}.`);
    if (rest[0]!.trim() === "") throw new UsageError("search needs a word to look for.");
    options.query = rest[0];
  } else if (command === "compare") {
    options.command = command;
    const rest = positional.slice(1);
    if (rest.length < 2) throw new UsageError("compare needs two sessions: vibe-atlas compare <A> <B> [--folder <dir>] [--json].");
    if (rest.length > 2) throw new UsageError(`unexpected argument ${rest[2]}.`);
    if (rest[0]!.trim() === "" || rest[1]!.trim() === "") throw new UsageError("compare needs two sessions: vibe-atlas compare <A> <B> [--folder <dir>] [--json].");
    options.compare = [rest[0]!, rest[1]!];
  } else if (command === "compare-sessions") {
    options.command = command;
    const rest = positional.slice(1);
    if (rest.length < 2) throw new UsageError("compare-sessions needs two sessions: vibe-atlas compare-sessions <A> <B> [--folder <dir>] [--json].");
    if (rest.length > 2) throw new UsageError(`unexpected argument ${rest[2]}.`);
    if (rest[0]!.trim() === "" || rest[1]!.trim() === "") throw new UsageError("compare-sessions needs two sessions: vibe-atlas compare-sessions <A> <B> [--folder <dir>] [--json].");
    options.compareSessions = [rest[0]!, rest[1]!];
  } else if (command === "import") {
    // `import <file.json> [--md <file>|--html <file>] [--json]`: a saved JSON export, rendered again.
    options.command = command;
    const rest = positional.slice(1);
    if (rest.length === 0 || rest[0]!.trim() === "") throw new UsageError("import needs a JSON file: vibe-atlas import <file.json> [--md <file>] [--html <file>] [--json].");
    if (rest.length > 1) throw new UsageError(`unexpected argument ${rest[1]}.`);
    options.importFile = rest[0]!;
  } else if (command === "compare-folders") {
    options.command = command;
    const rest = positional.slice(1);
    if (rest.length < 2) throw new UsageError("compare-folders needs two folders: vibe-atlas compare-folders <A> <B> [--days N] [--json].");
    if (rest.length > 2) throw new UsageError(`unexpected argument ${rest[2]}.`);
    if (rest[0]!.trim() === "" || rest[1]!.trim() === "") throw new UsageError("compare-folders needs two folders: vibe-atlas compare-folders <A> <B> [--days N] [--json].");
    options.compareFolders = [rest[0]!, rest[1]!];
  } else if (command === "compare-agents") {
    // `compare-agents <A> <B> [folder]`: the two agents, then the folder (default: here).
    options.command = command;
    const rest = positional.slice(1);
    if (rest.length < 2) throw new UsageError("compare-agents needs two agents: vibe-atlas compare-agents <A> <B> [folder] [--days N] [--json].");
    if (rest.length > 3) throw new UsageError(`unexpected argument ${rest[3]}.`);
    if (rest[0]!.trim() === "" || rest[1]!.trim() === "") throw new UsageError("compare-agents needs two agents: vibe-atlas compare-agents <A> <B> [folder] [--days N] [--json].");
    options.compareAgents = [rest[0]!, rest[1]!];
    options.dir = rest[2];
  } else if (command === "agent-report") {
    // `agent-report <agent> [folder]`: one agent, then the folder (default: here). The agent is
    // positional: `--agent` (another command's flag) is refused as such, not as a missing agent.
    options.command = command;
    if (options.agent !== undefined) {
      throw new UsageError("--agent applies only to recap, sessions, timeline, search, stats, heatmap, export, digest, files, report, file-history, commands, weekly and projects.");
    }
    const rest = positional.slice(1);
    if (rest.length === 0 || rest[0]!.trim() === "") throw new UsageError("agent-report needs an agent: vibe-atlas agent-report <agent> [folder] [--days N] [--limit N] [--json].");
    if (rest.length > 2) throw new UsageError(`unexpected argument ${rest[2]}.`);
    options.agentReport = rest[0]!;
    options.dir = rest[1];
  } else if (command !== undefined) {
    throw new UsageError(`unknown command ${command}.`);
  }
  const listing = options.command === "sessions";
  if ((options.setupWrite || options.yes || options.global || options.vscodeFile || options.editor) && options.command !== "setup") {
    throw new UsageError("--write, --remove, --yes, --global, --vscode-file and --editor apply only to setup.");
  }
  if ((options.yes || options.global || options.vscodeFile || options.editor) && !options.setupWrite) throw new UsageError("--yes, --global, --vscode-file and --editor go with setup --write <agent> or --remove <agent>.");
  if (options.editor && options.setupWrite?.agent !== "cline" && options.setupWrite?.agent !== "roo") throw new UsageError("--editor is for cline (setup --write cline --editor code) and roo (setup --write roo --global --editor code).");
  if (options.editor && options.setupWrite?.agent === "roo") {
    if (options.editor === "shared") throw new UsageError("--editor shared is Cline's own file; Roo Code's is in an editor's storage: code, insiders, vscodium, cursor or windsurf.");
    if (!options.global) throw new UsageError("--editor picks the editor of Roo Code's user file: use it with --global (the project's .roo/mcp.json has none).");
  }
  if (options.vscodeFile && options.setupWrite?.agent !== "vscode") throw new UsageError("--vscode-file is for vscode (setup --write vscode --vscode-file root).");
  if (options.vscodeFile === "root" && options.global) throw new UsageError("--vscode-file root is the project's .mcp.json; --global is VS Code's user profile. Use one.");
  if (options.global && options.setupWrite?.agent !== "cursor" && options.setupWrite?.agent !== "opencode" && options.setupWrite?.agent !== "mimocode" && options.setupWrite?.agent !== "roo" && options.setupWrite?.agent !== "kilo" && options.setupWrite?.agent !== "zed" && options.setupWrite?.agent !== "continue" && options.setupWrite?.agent !== "vscode") {
    throw new UsageError("--global is for cursor (~/.cursor/mcp.json), opencode (~/.config/opencode/opencode.json), mimocode (~/.config/mimocode/mimocode.json), roo (mcp_settings.json in the editor's Roo storage), kilo (~/.config/kilo/kilo.json), zed (Zed's settings.json), continue (~/.continue/mcpServers/vibe-atlas.yaml) and vscode (prints code --add-mcp); the other agents have one config file each.");
  }
  if (options.command === "export") {
    // `export` writes its own file (--html or --md); recap's flags are recap's.
    if (options.git || options.exportFile !== undefined || options.markdown) {
      throw new UsageError("--git, --since, --base, --head, --export and --markdown apply only to recap.");
    }
  } else if ((options.session !== undefined || options.git || options.exportFile !== undefined || options.markdown) && options.command !== "recap") {
    throw new UsageError("--session, --git, --since, --base, --head, --export and --markdown apply only to recap.");
  }
  if ((options.htmlFile !== undefined || options.mdFile !== undefined) && options.command !== "export" && options.command !== "digest" && options.command !== "report" && options.command !== "search" && options.command !== "timeline" && options.command !== "weekly" && options.command !== "compare-sessions" && options.command !== "import") {
    throw new UsageError("--html and --md apply only to export, digest, report, search, timeline, weekly, compare-sessions and import.");
  }
  if (options.htmlFile !== undefined && options.mdFile !== undefined) throw new UsageError("give one of --html and --md, once.");
  // `export --json` still prints the document after writing the file; the digest's, the
  // report's, the search's and the timeline's files are the whole output, so --json cannot come along.
  if (options.command === "digest" && options.json && (options.htmlFile !== undefined || options.mdFile !== undefined)) {
    throw new UsageError("--json, --html and --md each write the digest; use one.");
  }
  if (options.command === "report" && options.json && (options.htmlFile !== undefined || options.mdFile !== undefined)) {
    throw new UsageError("--json, --html and --md each write the report; use one.");
  }
  if (options.command === "search" && options.json && (options.htmlFile !== undefined || options.mdFile !== undefined)) {
    throw new UsageError("--json, --html and --md each write the search results; use one.");
  }
  if (options.command === "timeline" && options.json && (options.htmlFile !== undefined || options.mdFile !== undefined)) {
    throw new UsageError("--json, --html and --md each write the timeline; use one.");
  }
  if (options.command === "weekly" && options.json && (options.htmlFile !== undefined || options.mdFile !== undefined)) {
    throw new UsageError("--json, --html and --md each write the weekly summary; use one.");
  }
  if (options.command === "compare-sessions" && options.json && (options.htmlFile !== undefined || options.mdFile !== undefined)) {
    throw new UsageError("--json, --html and --md each write the comparison; use one.");
  }
  if (options.command === "import" && options.json && (options.htmlFile !== undefined || options.mdFile !== undefined)) {
    throw new UsageError("--json, --html and --md each write the imported document; use one.");
  }
  if (options.head !== undefined && options.base === undefined) throw new UsageError("--head needs --base: the pull request's commits are base..head.");
  if (options.base !== undefined && options.since !== undefined) throw new UsageError("--base reads a range of commits and --since a time window; use one.");
  if (options.markdown && options.json) throw new UsageError("--markdown and --json each print the whole recap; use one.");
  if (options.openMap && options.command !== "recap" && !listing) {
    throw new UsageError("--open applies only to recap and sessions.");
  }
  if (options.agent && options.command !== "recap" && options.command !== "sessions" && options.command !== "timeline" && options.command !== "search" && options.command !== "stats" && options.command !== "heatmap" && options.command !== "files" && options.command !== "file-history" && options.command !== "commands" && options.command !== "export" && options.command !== "digest" && options.command !== "report" && options.command !== "weekly" && options.command !== "projects" && !listing) {
    throw new UsageError("--agent applies only to recap, sessions, timeline, search, stats, heatmap, export, digest, files, report, file-history, commands, weekly and projects.");
  }
  if (options.days !== undefined && options.command !== "timeline" && options.command !== "stats" && options.command !== "heatmap" && options.command !== "files" && options.command !== "commands" && options.command !== "digest" && options.command !== "report" && options.command !== "overlaps" && options.command !== "compare-folders" && options.command !== "compare-agents" && options.command !== "weekly" && options.command !== "agent-report" && options.command !== "projects") {
    throw new UsageError("--days applies only to timeline, stats, heatmap, digest, files, report, overlaps, compare-folders, commands, compare-agents, weekly, agent-report and projects.");
  }
  if (options.minAgents !== undefined && options.command !== "overlaps") {
    throw new UsageError("--min-agents applies only to overlaps.");
  }
  // The digest is a period report: seven days unless --days says otherwise; the report: thirty.
  if (options.command === "digest" && options.days === undefined) options.days = 7;
  if (options.command === "weekly" && options.days === undefined) options.days = 7;
  if (options.command === "report" && options.days === undefined) options.days = 30;
  if (options.command === "heatmap" && options.days === undefined) options.days = 30;
  if (options.command === "overlaps" && options.days === undefined) options.days = 30;
  if (options.command === "compare-folders" && options.days === undefined) options.days = 30;
  if (options.command === "commands" && options.days === undefined) options.days = 30;
  if (options.command === "compare-agents" && options.days === undefined) options.days = 30;
  if (options.command === "projects" && options.days === undefined) options.days = 30;
  if (options.folder !== undefined && options.command !== "search" && options.command !== "export" && options.command !== "compare" && options.command !== "compare-sessions" && options.command !== "compare-folders" && options.command !== "file-history") {
    throw new UsageError("--folder applies only to search, export, compare, compare-sessions, compare-folders and file-history (name the folder with --folder <dir>).");
  }
  if ((options.prompts || options.all) && !listing) {
    throw new UsageError("--prompts and --all apply only to sessions.");
  }
  if (options.all && flagLimit) throw new UsageError("--all lists every session and --limit caps the list; use one.");
  if (options.csv && !listing) {
    throw new UsageError("--csv applies only to sessions.");
  }
  if (options.csv && options.json) throw new UsageError("--json and --csv each print the whole sessions list; use one.");
  if (options.csv && options.prompts) throw new UsageError("--prompts shows each session's first prompt in the table; --csv writes the prompt count, not the prompt. Use one.");
  if (options.limit !== undefined && options.command !== "search" && options.command !== "files" && options.command !== "commands" && options.command !== "projects" && options.command !== "agent-report" && !listing) {
    throw new UsageError("--limit applies only to sessions, search, files, commands, projects and agent-report.");
  }
  if (options.command === "commands" && options.limit !== undefined && options.limit > 100) {
    throw new UsageError("--limit for commands goes from 1 to 100 (default 20).");
  }
  if (options.command === "projects" && options.limit !== undefined && options.limit > 100) {
    throw new UsageError("--limit for projects needs a whole number from 1 to 100.");
  }
  if (options.command === "agent-report" && options.limit !== undefined && options.limit > 100) {
    throw new UsageError("--limit for agent-report needs a whole number from 1 to 100 (default 10).");
  }
  if (options.git && options.agent) {
    throw new UsageError("--agent picks whose transcripts to read; --git and --since read git. Use one or the other.");
  }
  if (options.git && options.session !== undefined) {
    throw new UsageError("--session reads a Claude Code transcript; --git and --since read git. Use one or the other.");
  }
  if (options.http && options.command === "serve") {
    const envOrigins = (env.VIBE_ATLAS_ALLOW_ORIGIN ?? "").split(",").map((v) => v.trim()).filter(Boolean);
    const origins = flagOrigins.length > 0 ? flagOrigins : envOrigins.map(normalizeOrigin);
    options.allowOrigins = [...new Set(origins)];
    const token = flagToken ?? (env.VIBE_ATLAS_TOKEN || undefined);
    if (token !== undefined) {
      if (token.length < MIN_TOKEN_LENGTH || /\s/.test(token)) {
        throw new UsageError(`--token needs at least ${MIN_TOKEN_LENGTH} characters and no spaces.`);
      }
      options.token = token;
    }
  } else if (flagOrigins.length > 0 || flagToken !== undefined) {
    // stdio has no origins or headers to check; a flag there is a mistake, not a setting.
    throw new UsageError("--allow-origin and --token apply only to --http.");
  }

  // `open` is the browser view a person starts to watch an agent work: live by default.
  // `scan` and `export` exit at once, so there is nothing to watch.
  // `recap --open` serves the map like `open`; a plain recap prints and exits.
  const serves = options.command === "open" || ((options.command === "recap" || listing) && options.openMap);
  options.live = options.command === "scan" || options.command === "export" || options.command === "agents" || options.command === "doctor" || options.command === "heatmap" || options.command === "files" || options.command === "file-history" || options.command === "commands" || options.command === "report" || options.command === "overlaps" || options.command === "weekly" || options.command === "compare-sessions" || options.command === "compare-folders" || options.command === "compare-agents" || options.command === "agent-report" || options.command === "projects" || ((options.command === "recap" || listing) && !options.openMap) ? false : (live ?? serves);
  return options;
}
