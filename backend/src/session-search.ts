/**
 * `vibe-atlas search`: find a word across the sessions the agent readers already record.
 *
 * What is searched is only what a reader already keeps for a recap: the session's recorded
 * prompt (its first, the one `sessions --prompts` shows), every file path an edit changed, and
 * every shell command line. Never the model's reasoning, tool outputs or file bodies: those are
 * not in a transcript a reader keeps, and nothing here opens a transcript again to find them.
 * Secrets are masked in everything printed, as in a recap. `--folder <dir>` searches every
 * session recorded for one folder; without it, the newest sessions whose readers can name their
 * folder anywhere on this machine are searched (the same folder list `recap` points at when a
 * folder has no sessions: `newestSessionFolders`).
 *
 * A hit is one session and one kind (`prompt`, `file` or `command`): what matched, a snippet
 * around the first match, and how many items of that kind matched. Hits are ranked by that count,
 * then newest. Loading reuses `loadForRow` from `session-list.ts`, the light parse `sessions` uses.
 *
 * The same ranked hits can be written as a file to share (`vibe-atlas search <query> --html
 * <file>` or `--md <file>`): {@link searchHtml} is one self-contained page (inline CSS, no
 * scripts, nothing loaded, every value escaped, print-friendly — the digest's page shell) and
 * {@link searchMarkdown} is Markdown. Both render the data {@link searchSessions} already built:
 * no extra queries. Titles, snippets and the folder pass {@link scrub} (secrets masked, the home
 * folder written `~`).
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { agentLabel, DIGEST_STYLE, escHtml, htmlDocument, mdCell, mdCode, mdCodeInline, pluralCount } from "./activity-digest.ts";
import { buildRecap, redactSecrets, type Agent, type ParsedSession, type Recap, type SessionFile, type TranscriptMeta } from "./session-recap.ts";
import { codexTitles, editsTitle, loadForRow, shortText, sliceText, TITLE_MAX } from "./session-list.ts";
import { scrub } from "./recap-export.ts";
import { AGENT_LABELS, findSessions, newestSessionFolders, type AgentChoice } from "./sessions.ts";

/** What a hit matched: the session's prompt, an edited file path, or a command line. */
export type SearchKind = "prompt" | "file" | "command";

export interface SearchHit {
  /** Session id (the transcript's own). */
  session: string;
  agent: Agent;
  /** The agent's title, or one made from the edits (masked, at most 60 characters). */
  title: string;
  /** The session file's last write, Unix ms. */
  modified: number;
  /** The session's first touch, Unix ms, when the transcript records it. */
  start?: number;
  /** The folder the session ran in, when the reader knows it. */
  folder?: string;
  kind: SearchKind;
  /** The matching text (masked, whitespace collapsed, at most 200 characters). */
  text: string;
  /** A short window around the first match (masked), with an ellipsis where it was cut. */
  snippet: string;
  /** How many items of this kind matched (prompts, file paths or commands). */
  matches: number;
}

export interface SearchResult {
  query: string;
  agent: AgentChoice;
  /** The folder searched, when `--folder` was given (resolved). */
  folder?: string;
  /** Sessions read. */
  sessions: number;
  /** Sessions with at least one hit. */
  matched: number;
  /** Hits before `limit`. */
  total: number;
  /** Machine-wide: transcripts too large to read (see {@link MAX_SESSION_BYTES}); `--folder` reads them. */
  skipped?: number;
  /** Transcripts that could not be read (removed, unreadable or corrupt); they are skipped. */
  unreadable?: number;
  /** The best hits, at most `limit`. */
  hits: SearchHit[];
  /** Milliseconds the search took. */
  ms: number;
}

export interface SearchOptions {
  query: string;
  /** Whose sessions to read (default `auto`: every agent). */
  agent?: AgentChoice;
  /** Only sessions recorded for this folder (every folder's sessions when absent). */
  folder?: string;
  /** Most hits returned (default {@link DEFAULT_SEARCH_LIMIT}). */
  limit?: number;
  env?: Record<string, string | undefined>;
  /** Sessions already found (`findSessions`), mostly for tests: skips the folder walk. */
  sessions?: SessionFile[];
  /** Machine-wide: how many of each agent's newest folders to look at (default 25). */
  folders?: number;
  /** Machine-wide: at most this many sessions are read, newest first (default 25). */
  newest?: number;
}

/** Hits returned by default. */
export const DEFAULT_SEARCH_LIMIT = 20;
/** A machine-wide search reads the newest 25 folders of each agent ... */
const SCAN_FOLDERS = 25;
/** ... and at most the newest 25 sessions of them (a transcript can be hundreds of megabytes). */
const SCAN_SESSIONS = 25;
/** Machine-wide, a transcript larger than this is not read (the p99 of a real history is 63 MB). */
export const MAX_SESSION_BYTES = 25 * 1024 * 1024;
/** Sessions read at once (I/O overlaps; parsing is one thread anyway). */
const CONCURRENCY = 3;
/** Longest matching text shown. */
const TEXT_MAX = 200;
/** Longest snippet shown. */
const SNIPPET_MAX = 90;
/** Kind order within one session when its hits tie on matches and time. */
const KIND_ORDER: Record<SearchKind, number> = { prompt: 0, file: 1, command: 2 };

/**
 * The query as tokens, lowercased: a single word is a substring; words separated by spaces must
 * all appear (so `fix login` finds "login: fix it" and not only the exact phrase).
 */
export function searchTokens(query: string): string[] {
  return [...new Set(query.toLowerCase().split(/\s+/).filter(Boolean))];
}

/** Occurrences of every token in `text`, or 0 when one is missing. Case-insensitive, non-overlapping. */
export function countMatches(text: string, tokens: readonly string[]): number {
  if (tokens.length === 0) return 0;
  const hay = text.toLowerCase();
  let total = 0;
  for (const token of tokens) {
    let at = hay.indexOf(token);
    if (at < 0) return 0;
    while (at >= 0) {
      total++;
      at = hay.indexOf(token, at + token.length);
    }
  }
  return total;
}

/** A flat, secret-masked window of `text` around the first token, with an ellipsis where it was cut. */
export function snippetAround(text: string, tokens: readonly string[], max = SNIPPET_MAX): string {
  const line = redactSecrets(text.replace(/\s+/g, " ").trim());
  if (line.length <= max) return line;
  const hay = line.toLowerCase();
  let at = -1;
  for (const token of tokens) {
    const found = hay.indexOf(token);
    if (found >= 0 && (at < 0 || found < at)) at = found;
  }
  if (at < 0) at = 0;
  const start = Math.max(0, Math.min(at - Math.floor((max - 20) / 2), line.length - max));
  const body = sliceText(line, start, start + max - 2);
  return `${start > 0 ? "…" : ""}${body}${start + body.length < line.length ? "…" : ""}`;
}

/** One item a kind matched: its text, its occurrence count, and when it happened. */
interface Matched {
  text: string;
  count: number;
  at?: number;
}

/** The hit for one kind, or undefined when nothing of that kind matched. */
function hitOf(
  kind: SearchKind,
  items: readonly Matched[],
  tokens: readonly string[],
  base: Omit<SearchHit, "kind" | "text" | "snippet" | "matches">,
): SearchHit | undefined {
  const matched = items.filter((item) => item.count > 0);
  if (matched.length === 0) return undefined;
  // The best item first (most matches, then earliest): its text is the snippet's window. The
  // hit's text names the items that matched, in time order, so three files do not read as one.
  const best = [...matched].sort((a, b) => b.count - a.count || (a.at ?? 0) - (b.at ?? 0) || a.text.localeCompare(b.text))[0]!;
  const shown = [...matched].sort((a, b) => (a.at ?? 0) - (b.at ?? 0) || a.text.localeCompare(b.text)).slice(0, 12);
  const more = matched.length - shown.length;
  const joined = shown.map((item) => item.text).join(kind === "command" ? " ; " : ", ") + (more > 0 ? ` (+${more} more)` : "");
  return {
    ...base,
    kind,
    text: shortText(joined, TEXT_MAX),
    snippet: snippetAround(best.text, tokens),
    matches: matched.length,
  };
}

/** The hits of one loaded session, one per kind that matched. */
export function hitsForSession(
  session: SessionFile,
  parsed: ParsedSession,
  meta: TranscriptMeta,
  recap: Recap,
  tokens: readonly string[],
  title?: string,
): SearchHit[] {
  const agent = parsed.agent ?? session.agent ?? "claude-code";
  const base = {
    session: session.id,
    agent,
    title: shortText(title ?? meta.title ?? editsTitle(recap), TITLE_MAX),
    modified: session.modified,
    ...(parsed.start !== undefined ? { start: parsed.start } : {}),
    // As in an export: the home folder is `~`, and a path segment that looks like a secret is masked.
    ...(parsed.cwd ?? session.cwd ? { folder: scrub(parsed.cwd ?? session.cwd!) } : {}),
  };
  const prompt = meta.prompt ? [{ text: meta.prompt, count: countMatches(meta.prompt, tokens), ...(parsed.start !== undefined ? { at: parsed.start } : {}) }] : [];
  const files = [...recap.edited, ...recap.outside].map((file) => ({ text: file.path, count: countMatches(file.path, tokens), ...(file.at !== undefined ? { at: file.at } : {}) }));
  const commands = parsed.touches
    .filter((touch) => touch.kind === "run" && touch.command !== undefined)
    .map((touch) => ({ text: touch.command!, count: countMatches(touch.command!, tokens), ...(touch.at !== undefined ? { at: touch.at } : {}) }));
  return [hitOf("prompt", prompt, tokens, base), hitOf("file", files, tokens, base), hitOf("command", commands, tokens, base)].filter(
    (hit): hit is SearchHit => hit !== undefined,
  );
}

/** Runs `work` over `items`, at most `limit` at a time, keeping their order. */
async function pool<T, R>(items: readonly T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await work(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
  return out;
}

/** What {@link sessionsForSearch} found: the sessions to read and how many were too large to read. */
export interface SessionScan {
  sessions: SessionFile[];
  skipped: number;
}

/**
 * The sessions a search reads. With `folder`, every session that agent(s) recorded for it (the
 * same lookup `sessions` uses), however large. Without, each agent's newest folders are found
 * first and their newest sessions read (at most `newest` of them, none over
 * {@link MAX_SESSION_BYTES}): a search of what was worked on lately, not an index of every
 * transcript ever written.
 */
export async function sessionsForSearch(options: SearchOptions): Promise<SessionScan> {
  const env = options.env ?? process.env;
  const agent = options.agent ?? "auto";
  if (options.folder) {
    const given = path.resolve(options.folder);
    const real = await fs.realpath(given).catch(() => given);
    return { sessions: await findSessions([...new Set([given, real])], agent, env), skipped: 0 };
  }
  const agents = (agent === "auto" ? (Object.keys(AGENT_LABELS) as AgentChoice[]).filter((a) => a !== "auto") : [agent]) as Agent[];
  const found = new Map<string, SessionFile>();
  for (const one of agents) {
    // One agent at a time: each reader walks its own store, and 37 at once would only queue on disk.
    const dirs = (await newestSessionFolders(one, env, options.folders ?? SCAN_FOLDERS)).map((f) => f.dir);
    if (dirs.length === 0) continue;
    for (const session of await findSessions([...new Set(dirs)], one, env)) found.set(session.file, session);
  }
  const newest = [...found.values()].sort((a, b) => b.modified - a.modified);
  const sessions: SessionFile[] = [];
  let skipped = 0;
  for (const session of newest) {
    if (sessions.length >= Math.max(0, options.newest ?? SCAN_SESSIONS)) break;
    const size = (await fs.stat(session.file).catch(() => null))?.size;
    if (size !== undefined && size > MAX_SESSION_BYTES) {
      skipped++;
      continue;
    }
    sessions.push(session);
  }
  return { sessions, skipped };
}

/**
 * Searches the recorded prompts, edited file paths and commands of `options.sessions` (or of the
 * sessions {@link sessionsForSearch} finds). Ranked by matches, then newest.
 */
export async function searchSessions(options: SearchOptions): Promise<SearchResult> {
  const started = performance.now();
  const tokens = searchTokens(options.query);
  if (tokens.length === 0) throw new Error("search needs a word to look for.");
  const env = options.env ?? process.env;
  const agent = options.agent ?? "auto";
  const scan = options.sessions ? { sessions: options.sessions, skipped: 0 } : await sessionsForSearch(options);
  const { sessions } = scan;
  const wantTitles = sessions.some((s) => s.agent === "codex" || s.agent === "open-interpreter");
  const titles = new Map<string, string>();
  if (wantTitles) {
    if (sessions.some((s) => s.agent === "codex")) for (const [id, name] of await codexTitles(env, "codex")) titles.set(id, name);
    if (sessions.some((s) => s.agent === "open-interpreter")) for (const [id, name] of await codexTitles(env, "open-interpreter")) titles.set(id, name);
  }
  // One transcript that cannot be read (removed since it was found, unreadable, a corrupt database)
  // is skipped: the search still reads the others.
  let unreadable = 0;
  const loaded = (
    await pool(sessions, CONCURRENCY, async (session) => {
      try {
        const { parsed, meta } = await loadForRow(session, session.cwd ?? options.folder ?? process.cwd(), true);
        // Paths are shown relative to the session's own folder, as `sessions` and `recap` show them.
        const recap = buildRecap(parsed, [parsed.cwd ?? session.cwd ?? options.folder ?? process.cwd()]);
        return { session, parsed, meta, recap };
      } catch {
        unreadable++;
        return undefined;
      }
    })
  ).filter((row): row is NonNullable<typeof row> => row !== undefined);
  const hits: SearchHit[] = [];
  for (const { session, parsed, meta, recap } of loaded) {
    const own = (parsed.agent ?? session.agent) === "codex" || (parsed.agent ?? session.agent) === "open-interpreter" ? titles.get(session.id) : undefined;
    hits.push(...hitsForSession(session, parsed, meta, recap, tokens, own));
  }
  hits.sort(
    (a, b) =>
      b.matches - a.matches ||
      (b.start ?? b.modified) - (a.start ?? a.modified) ||
      KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
      a.session.localeCompare(b.session),
  );
  const limit = Math.max(1, options.limit ?? DEFAULT_SEARCH_LIMIT);
  return {
    query: options.query,
    agent,
    ...(options.folder ? { folder: path.resolve(options.folder) } : {}),
    sessions: loaded.length,
    ...(scan.skipped > 0 ? { skipped: scan.skipped } : {}),
    ...(unreadable > 0 ? { unreadable } : {}),
    matched: new Set(hits.map((hit) => hit.session)).size,
    total: hits.length,
    hits: hits.slice(0, limit),
    ms: Math.round(performance.now() - started),
  };
}

const plural = (n: number, one: string, many = `${one}s`) => (n === 1 ? one : many);

function clock(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** The search as text for a terminal: one block per hit with everything a hit carries. */
export function searchText(result: SearchResult): string {
  const where = result.folder
    ? `${result.sessions} ${plural(result.sessions, "session")} recorded for ${path.basename(result.folder) || result.folder}`
    : `${result.sessions} ${plural(result.sessions, "session")} on this machine`;
  const skipped =
    (result.skipped
      ? `\nSkipped ${result.skipped} transcript${result.skipped === 1 ? "" : "s"} larger than ${Math.round(MAX_SESSION_BYTES / 1024 / 1024)} MB; --folder <dir> searches one folder's, however large.`
      : "") +
    (result.unreadable ? `\nSkipped ${result.unreadable} transcript${result.unreadable === 1 ? "" : "s"} that could not be read.` : "");
  if (result.total === 0) {
    return `No prompt, file path or command in ${where} matched ${JSON.stringify(result.query)}.\nTry another word, --agent <name>, or --folder <dir> to search every session of one folder.${skipped}`;
  }
  const out = [`Search for ${JSON.stringify(result.query)} in ${where}: ${result.total} ${plural(result.total, "hit")} in ${result.matched} ${plural(result.matched, "session")}.`];
  if (result.hits.length < result.total) out.push(`Showing the best ${result.hits.length} of ${result.total} hits.`);
  out.push("");
  result.hits.forEach((hit, i) => {
    out.push(
      `  ${i + 1}. ${clock(hit.start ?? hit.modified)} · ${AGENT_LABELS[hit.agent]} · ${hit.kind} · ${hit.matches} ${plural(hit.matches, "match", "matches")} · ${hit.session}`,
    );
    out.push(`     "${hit.title}"`);
    out.push(`     ${hit.snippet}`);
  });
  if (skipped) out.push(skipped);
  out.push("");
  out.push("Only prompts, edited file paths and commands are searched; secrets are masked. Recap one: vibe-atlas recap <folder> <#>.");
  return out.join("\n");
}

// ---------------------------------------------------------------------------------------------
// A file to share: the ranked hits as Markdown or one self-contained HTML page

/** How the search document is rendered (`--md <file>`, `--html <file>`). */
export interface SearchDocOptions {
  /** Vibe Atlas version, for the footer. */
  version?: string;
  /** The home folder to write as `~` (default: this user's). */
  home?: string;
  /** When the file was made (Unix ms; default now). */
  now?: number;
}

/** One self-contained page: the digest's inline stylesheet plus the search metadata and snippet cells. */
export const SEARCH_STYLE = `${DIGEST_STYLE}
.meta th{width:8.5em;white-space:nowrap;border-top:1px solid var(--line)}.meta tr:first-child th,.meta tr:first-child td{border-top:0}
.snippet{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.88em;word-break:break-word}
`;

const localDay = (ms: number): string => clock(ms).slice(0, 10);

function searchWho(result: SearchResult): string {
  return result.agent === "auto" ? "" : ` for ${agentLabel(result.agent)}`;
}

function searchFolder(result: SearchResult, home: string): string {
  return result.folder ? scrub(result.folder, home) : "all folders on this machine";
}

function searchTitle(result: SearchResult, folder: string): string {
  return `Search for "${result.query}" in ${folder}${searchWho(result)}`;
}

/** The span of the hits shown, as local days: one day, `A to B`, or `none` when nothing matched. */
function searchPeriod(result: SearchResult): string {
  if (result.hits.length === 0) return "none";
  let first = Infinity;
  let last = -Infinity;
  for (const hit of result.hits) {
    const at = hit.start ?? hit.modified;
    if (at < first) first = at;
    if (at > last) last = at;
  }
  const from = localDay(first);
  const to = localDay(last);
  return from === to ? from : `${from} to ${to}`;
}

function searchScope(result: SearchResult): string {
  const bits = [`${pluralCount(result.total, "hit")} in ${pluralCount(result.matched, "session")}`, `${pluralCount(result.sessions, "session")} searched`];
  if (result.hits.length < result.total) bits.push(`showing the best ${result.hits.length} of ${result.total} hits`);
  if (result.skipped) bits.push(`skipped ${pluralCount(result.skipped, "transcript")} larger than ${Math.round(MAX_SESSION_BYTES / 1024 / 1024)} MB`);
  if (result.unreadable) bits.push(`skipped ${pluralCount(result.unreadable, "transcript")} that could not be read`);
  return bits.join(" · ");
}

function searchEmpty(result: SearchResult, folder: string): string {
  const where = result.folder
    ? `${pluralCount(result.sessions, "session")} recorded for ${folder}`
    : `${pluralCount(result.sessions, "session")} on this machine`;
  const who = result.agent === "auto" ? "" : ` (${agentLabel(result.agent)} only)`;
  return `No prompt, file path or command in ${where}${who} matched ${JSON.stringify(result.query)}.`;
}

function searchFooter(options: SearchDocOptions, html: boolean): string {
  const date = new Date(options.now ?? Date.now()).toISOString().slice(0, 10);
  const made = html
    ? `Made with <code>vibe-atlas search</code>${options.version ? ` ${escHtml(options.version)}` : ""} on ${date}.`
    : `Made with \`vibe-atlas search\`${options.version ? ` ${options.version}` : ""} on ${date}.`;
  const privacy = "Only recorded prompts, edited file paths and commands are searched; secrets are masked; the home folder written `~`.";
  if (!html) return `${made} ${privacy}`;
  return `${made} ${privacy.replace("`~`", "<code>~</code>")} This file loads nothing and runs no scripts.`;
}

/**
 * The search as a Markdown document (`vibe-atlas search <query> --md <file>`): the query, folder,
 * period and scope, then a table of the ranked hits (time, agent, session, kind, matches, title
 * and the masked matching snippet), or the no-results message when nothing matched.
 */
export function searchMarkdown(result: SearchResult, options: SearchDocOptions = {}): string {
  const home = options.home ?? os.homedir();
  const folder = searchFolder(result, home);
  const title = searchTitle(result, folder);
  const out: string[] = [`# ${mdCell(title)}`, ""];
  out.push(`- **Query:** ${mdCodeInline(result.query)}`);
  out.push(`- **Folder:** ${result.folder ? mdCodeInline(folder) : mdCell(folder)}`);
  out.push(`- **Period:** ${mdCell(searchPeriod(result))}`);
  out.push(`- **Agent:** ${result.agent === "auto" ? "all agents" : mdCell(agentLabel(result.agent))}`);
  out.push(`- **Hits:** ${mdCell(searchScope(result))}`, "");
  if (result.total === 0) {
    out.push(mdCell(searchEmpty(result, folder)), "");
  } else {
    out.push("## Hits", "", "| # | Time | Agent | Session | Kind | Matches | Title | Snippet |", "|--:|---|---|---|---|--:|---|---|");
    result.hits.forEach((hit, i) => {
      const titleText = scrub(hit.title, home);
      const snippetText = scrub(hit.snippet, home);
      out.push(
        `| ${i + 1} | ${mdCell(clock(hit.start ?? hit.modified))} | ${mdCell(agentLabel(hit.agent))} | ${mdCode(hit.session)} | ${hit.kind} | ${hit.matches} | ${mdCell(titleText)} | ${mdCell(snippetText)} |`,
      );
    });
    out.push("");
  }
  out.push("---", "", searchFooter(options, false));
  return `${out.join("\n")}\n`;
}

/**
 * The search as one self-contained, script-free, print-friendly HTML page (`vibe-atlas search
 * <query> --html <file>`): title, the query/folder/period/scope table, then the ranked hits
 * table, or the no-results message when nothing matched. Uses the digest's page shell: inline
 * CSS allowed by SHA-256 hash in a CSP (`default-src 'none'`), no scripts, links, images or URLs,
 * every value escaped.
 */
export function searchHtml(result: SearchResult, options: SearchDocOptions = {}): string {
  const home = options.home ?? os.homedir();
  const folder = searchFolder(result, home);
  const title = searchTitle(result, folder);
  const body: string[] = [`<h1>${escHtml(title)}</h1>`];
  const meta: [string, string][] = [
    ["Query", `<code>${escHtml(result.query)}</code>`],
    ["Folder", result.folder ? `<code>${escHtml(folder)}</code>` : escHtml(folder)],
    ["Period", escHtml(searchPeriod(result))],
    ["Agent", result.agent === "auto" ? "all agents" : escHtml(agentLabel(result.agent))],
    ["Hits", escHtml(searchScope(result))],
  ];
  body.push(`<table class="meta"><tbody>\n${meta.map(([key, value]) => `<tr><th>${escHtml(key)}</th><td>${value}</td></tr>`).join("\n")}\n</tbody></table>`);
  if (result.total === 0) {
    body.push(`<p class="empty">${escHtml(searchEmpty(result, folder))}</p>`);
  } else {
    const rows = result.hits
      .map((hit, i) => {
        const titleText = scrub(hit.title, home);
        const snippetText = scrub(hit.snippet, home);
        return `<tr><td class="num">${i + 1}</td><td>${escHtml(clock(hit.start ?? hit.modified))}</td><td>${escHtml(agentLabel(hit.agent))}</td><td class="path">${escHtml(hit.session)}</td><td>${escHtml(hit.kind)}</td><td class="num">${hit.matches}</td><td>${escHtml(titleText)}</td><td class="snippet">${escHtml(snippetText)}</td></tr>`;
      })
      .join("\n");
    body.push(
      `<section aria-labelledby="h-hits"><h2 id="h-hits">Hits</h2><table><thead><tr><th class="num">#</th><th>Time</th><th>Agent</th><th>Session</th><th>Kind</th><th class="num">Matches</th><th>Title</th><th>Snippet</th></tr></thead><tbody>\n${rows}\n</tbody></table></section>`,
    );
  }
  body.push(`<p class="note">${escHtml("Only recorded prompts, edited file paths and commands are searched; secrets are masked and the home folder is written ~.")}</p>`);
  return htmlDocument(title, body, searchFooter(options, true), { version: options.version, style: SEARCH_STYLE });
}
