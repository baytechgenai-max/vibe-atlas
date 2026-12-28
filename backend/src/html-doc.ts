/**
 * Shared pieces of the one-file documents (`--html <file>` and, in part, `--md <file>`): the
 * escaping helpers, and the self-contained page shell every HTML document goes through.
 *
 * The page loads nothing: CSS inline only, allowed by its SHA-256 hash in a
 * Content-Security-Policy that blocks everything else (`default-src 'none'`); no scripts, links,
 * images or URLs; every value escaped; print-friendly. Kept in its own module so the builders that
 * render the documents (digest, report, search, timeline) share one shell without importing each
 * other in a cycle. `activity-digest.ts` re-exports these for the modules that import them there.
 */
import { createHash } from "node:crypto";
import { AGENT_SHORT } from "./session-list.ts";
import type { SessionRow } from "./types.ts";

export type DocAgent = SessionRow["agent"];

export const pluralCount = (count: number, word: string): string => `${count.toLocaleString("en-US")} ${word}${count === 1 ? "" : "s"}`;
export const agentLabel = (agent: DocAgent): string => AGENT_SHORT[agent] ?? agent;
export const escHtml = (text: string): string => text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/**
 * Each whitespace run that holds a line break (CR or LF) becomes one space; other runs are kept
 * as they are. `/\s+/g` consumes a run in one go, so a 100,000-space title costs one pass; the
 * older `\s*[\r\n]+\s*` retried from every position and took minutes on such a string (ReDoS).
 */
function collapseBreaks(text: string): string {
  if (text.indexOf("\n") < 0 && text.indexOf("\r") < 0) return text;
  return text.replace(/\s+/g, (run) => (run.includes("\n") || run.includes("\r") ? " " : run));
}

/** Text safe in a Markdown table cell or heading: no line break (LF or a lone CR), HTML and emphasis characters escaped. */
export function mdCell(text: string): string {
  return collapseBreaks(text).replace(/[\\`*_[\]<>|#~]/g, (c) => `\\${c}`);
}

/** One inline code span for `clean` (already on one line): a fence longer than every backtick run, padded as GFM expects. */
function mdCodeSpan(clean: string): string {
  if (clean === "") return "` `"; // an empty code span, not two stray backticks
  // A backtick string as long as the fence would close the span early (`a``b` must not sit in a
  // two-backtick span): fence with one more backtick than the longest run in the text, and pad
  // with spaces when the fence is longer than one, the text starts or ends with a backtick, or it
  // both starts and ends with a space (not all U+0020 spaces): GFM strips one leading and trailing
  // space when both are there and the content is not all spaces, so the padding is what keeps
  // them. "All spaces" is about U+0020 only: a tab, NBSP or ideographic space is content, so
  // " \t " is still stripped by GFM and needs the padding (String#trim would call it empty).
  const longest = Math.max(0, ...(clean.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(longest + 1);
  const spacedEdges = clean.startsWith(" ") && clean.endsWith(" ") && /[^ ]/.test(clean);
  const pad = fence.length > 1 || clean.startsWith("`") || clean.endsWith("`") || spacedEdges ? " " : "";
  return `${fence}${pad}${clean}${pad}${fence}`;
}

/** A path as inline code, safe in a table cell (GFM needs `\|` even inside code). */
export function mdCode(text: string): string {
  return mdCodeSpan(collapseBreaks(text).replace(/\|/g, "\\|"));
}

/**
 * A path as inline code outside a table (a paragraph or bullet): a pipe needs no escape there,
 * and GFM only removes the `\|` escape inside table cells, so escaping it here would show a
 * backslash before every pipe.
 */
export function mdCodeInline(text: string): string {
  return mdCodeSpan(collapseBreaks(text));
}

// One self-contained page: inline CSS only, allowed by SHA-256 hash in a Content-Security-Policy
// that blocks everything else; no <script>, no URL, no link or image; every value escaped.
export const DIGEST_STYLE = `
:root{color-scheme:light dark;--bg:#fbfbfa;--fg:#1d1d1f;--muted:#6b6b70;--line:#e3e3e6;--card:#fff}
@media (prefers-color-scheme:dark){:root{--bg:#141416;--fg:#ececef;--muted:#9a9aa2;--line:#2c2c31;--card:#1c1c20}}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:960px;margin:0 auto;padding:24px 16px 48px}
h1{font-size:1.4rem;margin:0 0 4px}h2{font-size:1.05rem;margin:28px 0 8px}
.sub,.note,footer,.files .label{color:var(--muted)}.sub{margin:0 0 16px}
table{width:100%;border-collapse:collapse;background:var(--card);border:1px solid var(--line);border-radius:8px;overflow:hidden}
th,td{text-align:left;padding:6px 10px;border-top:1px solid var(--line);vertical-align:top}th{font-weight:600;color:var(--muted);border-top:0}
.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.path,code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.88em;word-break:break-all}
.files{margin:8px 0 0}.files code{background:var(--card);border:1px solid var(--line);border-radius:4px;padding:1px 4px}
.empty{font-size:1.05rem;margin:24px 0}
footer{margin-top:32px;font-size:.85em;border-top:1px solid var(--line);padding-top:12px}
@media print{
:root{color-scheme:light;--bg:#fff;--fg:#111;--muted:#555;--line:#ccc;--card:#fff}
@page{margin:16mm}
body{background:#fff;color:#111;font-size:11pt}
main{max-width:none;padding:0}
h1{font-size:18pt}h2{font-size:13pt;break-after:avoid;page-break-after:avoid}
tr{break-inside:avoid;page-break-inside:avoid}thead{display:table-header-group}
table{overflow:visible;border-radius:0}
.files{break-inside:avoid;page-break-inside:avoid}
footer{margin-top:18pt}
}
`;

export const sha256 = (text: string): string => `'sha256-${createHash("sha256").update(text, "utf8").digest("base64")}'`;

/**
 * One self-contained page shell shared by the documents that ship a `--html <file>` (digest,
 * report, search, timeline): inline CSS only (`style`, the digest's by default) allowed by its
 * SHA-256 hash in a Content-Security-Policy that blocks everything else; no scripts, links,
 * images or URLs.
 */
export function htmlDocument(title: string, body: string[], footer: string, options: { version?: string; style?: string } = {}): string {
  const style = options.style ?? DIGEST_STYLE;
  const csp = `default-src 'none'; style-src ${sha256(style)}; base-uri 'none'; form-action 'none'`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="vibe-atlas${options.version ? ` ${escHtml(options.version)}` : ""}">
<title>${escHtml(title)}</title>
<style>${style}</style>
</head>
<body>
<main>
${body.filter(Boolean).join("\n")}
<footer>${footer}</footer>
</main>
</body>
</html>
`;
}
