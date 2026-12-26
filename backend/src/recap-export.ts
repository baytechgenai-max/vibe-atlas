/**
 * `vibe-atlas recap --export recap.html`: one self-contained HTML file with a session's recap and
 * its replay timeline, made to be shared (a pull request, a chat, a ticket).
 *
 * What it holds, and only that: paths relative to the folder (in a home folder written `~/...`,
 * elsewhere outside the folder relative to it, `../x`),
 * line counts, flags (the reason, never the command line), the agent, times and durations. Never
 * a prompt, a title the agent gave the session, a line of a file, a command, a search pattern or
 * an absolute path into a home folder. Every string that goes in passes {@link scrub}: secrets
 * masked, home folders replaced. The page loads nothing: no network, CSS and script inline, a
 * Content-Security-Policy that allows only that inline script and style (by hash) and no
 * connection at all. Without JavaScript it is still the whole recap; the script only plays the
 * timeline.
 */
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import type { SessionTimeline, TimelineKind } from "./types.ts";
import { commitsText, redactSecrets, type Recap, type RecapFile } from "./session-recap.ts";
import { reviewCounts, reviewOf, type Review, type ReviewStatus } from "./session-review.ts";

export interface ExportOptions {
  /** The home folder to write as `~` (default: this user's). */
  home?: string;
  /** Vibe Atlas version, for the footer. */
  version?: string;
  /** When the file was made (Unix ms; default now). */
  now?: number;
}

/**
 * Makes a string safe to share: secrets masked, the home folder (this user's, or any
 * `/Users/<name>`, `/home/<name>`, `C:\Users\<name>`) written `~`.
 */
export function scrub(text: string, home = os.homedir()): string {
  let out = text;
  // The home folder as a whole path segment: with home `/Users/bob`, `/Users/bobby/x` is another
  // user's folder (the rule below writes it `~/x`), not `~by/x`. A home written `/Users/bob` must
  // not cut into a Windows path's drive: `C:/Users/bob/x` is left for the drive-letter rule below
  // (so it reads `~/x`, not `C:~/x`), which is why a match right after `X:` is skipped here.
  const sep = /[\\/]+$/.exec(home)?.[0] ?? "";
  const bare = sep ? home.slice(0, -sep.length) : home;
  if (bare.length > 1) {
    const escaped = bare.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // Followed by a separator, the end, or a character no path segment here holds.
    out = out.replace(new RegExp(`(?<![A-Za-z]:)${escaped}(?=$|[\\\\/\\s"'\`<>|:;,()\\[\\]{}])`, "g"), "~");
  }
  out = out
    // `/` or `\` before the drive covers file URLs (`file:///C:/Users/...`) and device paths.
    .replace(/(^|[\s"'(=:/\\])[A-Za-z]:[\\/]Users[\\/][^\\/\s"']+/gi, "$1~")
    .replace(/(^|[\s"'(=:])\/(?:Users|home)\/[^/\s"']+/g, "$1~")
    .replace(/^\/root(?=\/|$)/, "~");
  // Secrets are masked in each path segment on its own: across the slashes, the rule for long
  // opaque strings would take a whole ordinary path (`/tmp/build-1234/x/y.txt`) for a key.
  return out.split(/([\\/])/).map((part) => (part === "/" || part === "\\" ? part : redactSecrets(part))).join("");
}

/** A Windows path: a drive letter (`C:\` or `C:/`) or a UNC share (`\\server\share`). */
const WINDOWS_ABS = /^(?:[A-Za-z]:[\\/]|\\\\)/;

/** An absolute path as written: POSIX `/...`, Windows `C:\...` or `C:/...`, UNC `\\...`. */
const absoluteShared = (p: string): boolean => p.startsWith("/") || WINDOWS_ABS.test(p);

/** The drive (`C:`) or UNC share (`\\server\share`, `//server/share`) a Windows path starts with, or undefined. */
function windowsTop(file: string): string | undefined {
  return /^(?:[A-Za-z]:|(?:\\\\|\/\/)[^\\/]+[\\/][^\\/]+)/.exec(file)?.[0];
}

/**
 * A path outside the folder as a shared file shows it: relative to the folder (`../other/x`), a
 * home folder as `~`, secrets masked. A Windows path on another drive or UNC share has no
 * relative form: its drive or share is named in angle brackets (`<D:>/work/x`), never the
 * absolute path. Windows paths compare as Windows does, on any host.
 */
export function sharedOutsidePath(root: string, file: string, home = os.homedir()): string {
  // A file in the home folder is already shareable as `~/...` (or `~\...`): keep that form.
  const p = scrub(file, home);
  if (!absoluteShared(p)) return p;
  const win = WINDOWS_ABS.test(root) || WINDOWS_ABS.test(file);
  const rel = win ? path.win32.relative(root, file) : path.posix.relative(root, file);
  if (!absoluteShared(rel)) return scrub(rel, home);
  const top = windowsTop(file);
  return scrub(top ? `<${top}>${file.slice(top.length)}` : file.replace(/^[\\/]+/, ""), home);
}

/**
 * One command line for display: whitespace collapsed, the home folder written `~`, secrets masked
 * in the whole line.
 *
 * Home first: `redactSecrets` treats a long run of letters, digits, `_`, `-`, `+` and `/` as an
 * opaque key, so a deep home folder (`/Users/me/Documents/.../project-10k/x`) passed through it
 * whole became `/***` instead of `~/...`. `scrub` replaces the home prefix before any masking,
 * then `redactSecrets` still sees the whole line (Bearer tokens, `scheme://user:pass@host` URLs
 * and other secrets that cross a slash).
 */
export function maskCommandLine(command: string, home = os.homedir()): string {
  const line = command.replace(/\s+/g, " ").trim();
  return scrub(redactSecrets(scrub(line, home)), home);
}

export const AGENT: Record<Recap["source"], string> = { "claude-code": "Claude Code", codex: "Codex", "open-interpreter": "Open Interpreter", cursor: "Cursor", gemini: "Gemini CLI", opencode: "OpenCode", mimocode: "MiMo Code", copilot: "Copilot CLI", cline: "Cline", roo: "Roo Code", kilo: "Kilo Code", aider: "Aider", zed: "Zed", continue: "Continue", vscode: "VS Code Copilot Chat", goose: "Goose", qwen: "Qwen Code", kimi: "Kimi CLI", crush: "Crush", openhands: "OpenHands", codewhale: "Codewhale", omp: "oh-my-pi", forge: "Forge", pi: "pi", janus: "Janus", reasonix: "Reasonix", freehand: "FreeHand", deepcode: "Deep Code CLI", vibe: "Mistral Vibe", "amazon-q": "Amazon Q CLI", codebuff: "Codebuff", jcode: "jcode", qoder: "Qoder CLI", qodercn: "Qoder CLI CN", droid: "Factory Droid CLI", devin: "Devin CLI", git: "Git" };

/**
 * Every path the recap names, as a shared file writes it: inside the folder relative, in a home
 * folder `~/...`, anywhere else relative to the folder (`../other/x`), secrets masked. No
 * absolute path leaves the machine.
 */
export function sharedPaths(recap: Recap, home = os.homedir()): Map<string, string> {
  const out = new Map<string, string>();
  for (const f of [...recap.edited, ...(recap.byCommands?.files ?? [])]) out.set(f.path, scrub(f.path, home));
  for (const f of recap.outside) {
    const p = scrub(f.path, home);
    out.set(f.path, absoluteShared(p) ? sharedOutsidePath(recap.root, f.path, home) : p);
  }
  return out;
}

/** The review as a shared file shows it: no command, every path shareable. */
export interface SharedReviewItem {
  status: ReviewStatus;
  label: string;
  detail: string;
  files: string[];
}

export const STATUS_WORDS: Record<ReviewStatus, string> = { look: "Look", ok: "OK", unknown: "Unknown", note: "Note" };

export function sharedReview(recap: Recap, home = os.homedir()): { review: Review; items: SharedReviewItem[] } {
  const review = recap.review ?? reviewOf(recap);
  const paths = sharedPaths(recap, home);
  const items = review.items.map((item) => ({
    status: item.status,
    label: item.label,
    detail: scrub(item.detail, home),
    // The command (item.command) is never shared: a command line can carry anything.
    files: (item.files ?? []).map((f) => paths.get(f) ?? scrub(f, home)),
  }));
  return { review, items };
}

interface ExportFile {
  p: string;
  add: number;
  del: number;
  tags: string[];
  risk?: string;
}

interface ExportData {
  /** Paths of the timeline (scrubbed), events pointing into them. */
  timeline: Pick<SessionTimeline, "start" | "end" | "risky" | "events" | "counts" | "outside" | "cap"> & { paths: string[] } | null;
  /** Timeline path index → row id in the file tables, for lighting rows during the replay. */
  rows: Record<number, string>;
}

const esc = (text: string) => text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

function iso(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
}

function duration(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return "under a minute";
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** The rows of one file table, sanitized. */
function files(list: readonly RecapFile[], home: string, extra: (f: RecapFile) => string[] = () => []): ExportFile[] {
  return list.map((f) => ({
    p: scrub(f.path, home),
    add: f.added,
    del: f.removed,
    tags: [f.deleted ? "deleted" : f.created ? "new" : "", f.edits > 1 ? `${f.edits} edits` : "", ...extra(f)].filter(Boolean),
    ...(f.risk ? { risk: scrub(f.risk, home) } : {}),
  }));
}

function table(id: string, caption: string, rows: ExportFile[], rowIds: Map<string, string>): string {
  if (rows.length === 0) return "";
  const body = rows
    .map((r) => {
      const rid = rowIds.get(r.p);
      return `<tr${rid ? ` id="${rid}"` : ""}${r.risk ? ' class="risk"' : ""}><td class="path">${esc(r.p)}</td><td class="num add">+${r.add}</td><td class="num del">−${r.del}</td><td>${esc([...r.tags, ...(r.risk ? [r.risk] : [])].join("; "))}</td></tr>`;
    })
    .join("\n");
  return `<section aria-labelledby="${id}"><h2 id="${id}">${esc(caption)}</h2><table><thead><tr><th>File</th><th class="num">Added</th><th class="num">Removed</th><th>Notes</th></tr></thead><tbody>\n${body}\n</tbody></table></section>`;
}

const STYLE = `
:root{color-scheme:light dark;--bg:#fbfbfa;--fg:#1d1d1f;--muted:#6b6b70;--line:#e3e3e6;--card:#fff;--edit:#0a84a8;--read:#4a6cf7;--risk:#c4314b;--add:#1a7f37;--del:#b3261e;--now:#f5b400}
@media (prefers-color-scheme:dark){:root{--bg:#141416;--fg:#ececef;--muted:#9a9aa2;--line:#2c2c31;--card:#1c1c20;--edit:#35c4e6;--read:#8ea2ff;--risk:#ff6b81;--add:#4cc46a;--del:#ff7a6e}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:960px;margin:0 auto;padding:24px 16px 48px}h1{font-size:1.4rem;margin:0 0 4px}h2{font-size:1.05rem;margin:28px 0 8px}
.sub,.note,footer{color:var(--muted)}.sub{margin:0 0 16px}
.chips{display:flex;flex-wrap:wrap;gap:8px;padding:0;margin:0;list-style:none}.chips li{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:6px 10px}.chips b{font-variant-numeric:tabular-nums}
table{width:100%;border-collapse:collapse;background:var(--card);border:1px solid var(--line);border-radius:8px;overflow:hidden}
th,td{text-align:left;padding:6px 10px;border-top:1px solid var(--line);vertical-align:top}th{font-weight:600;color:var(--muted);border-top:0}
.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}.add{color:var(--add)}.del{color:var(--del)}
.path{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.88em;word-break:break-all}
tr.risk td:first-child{box-shadow:inset 3px 0 var(--risk)}tr.done td{background:color-mix(in srgb,var(--edit) 10%,transparent)}tr.now td{background:color-mix(in srgb,var(--now) 30%,transparent)}
ul.flags{padding-left:20px}ul.flags li::marker{color:var(--risk)}
ul.review{list-style:none;padding:0;margin:0;background:var(--card);border:1px solid var(--line);border-radius:8px}ul.review li{padding:8px 12px;border-top:1px solid var(--line)}ul.review li:first-child{border-top:0}
.st{display:inline-block;min-width:5.2em;font-weight:600;font-size:.85em}.st-look{color:var(--risk)}.st-ok{color:var(--add)}.st-unknown,.st-note{color:var(--muted)}ul.review .files{display:block;margin:2px 0 0 5.6em}
.replay{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:12px}
.controls{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:8px}.controls button{font:inherit;padding:4px 12px;border-radius:6px;border:1px solid var(--line);background:var(--bg);color:var(--fg);cursor:pointer}
.controls input[type=range]{flex:1 1 200px}svg.track{width:100%;height:56px;display:block}svg .e{fill:var(--edit)}svg .r{fill:var(--read)}svg .x{fill:var(--risk)}svg .head{stroke:var(--now);stroke-width:2}svg .base{stroke:var(--line)}
#now{min-height:1.5em;font-variant-numeric:tabular-nums}.js-only{display:none}.has-js .js-only{display:flex}
footer{margin-top:32px;font-size:.85em;border-top:1px solid var(--line);padding-top:12px}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
`;

/**
 * Plays the timeline: a range input and play button move the playhead; every row edited so far is
 * marked, the touches at the playhead highlighted. Reads its data from the JSON block; no network.
 */
const SCRIPT = `
(function(){
var el=document.getElementById("data");if(!el)return;var d=JSON.parse(el.textContent);var t=d.timeline;if(!t)return;
document.documentElement.className+=" has-js";
var span=Math.max(1,t.end-t.start),ev=t.events,risky={};t.risky.forEach(function(i){risky[i]=1});
var svg=document.getElementById("track"),NS=svg.namespaceURI,W=1000;
function mk(n,a){var e=document.createElementNS(NS,n);for(var k in a)e.setAttribute(k,a[k]);return e}
svg.appendChild(mk("line",{x1:0,x2:W,y1:28,y2:28,"class":"base"}));
ev.forEach(function(e){var x=e.t/span*W,edit=e.k==="edit",r=edit&&e.p.some(function(i){return risky[i]});
svg.appendChild(mk("rect",{x:x-1,y:edit?6:32,width:2.5,height:18,"class":r?"x":edit?"e":"r"}))});
var head=mk("line",{x1:0,x2:0,y1:0,y2:56,"class":"head"});svg.appendChild(head);
var range=document.getElementById("pos"),play=document.getElementById("play"),speed=document.getElementById("speed"),now=document.getElementById("now");
range.max=String(span);var pos=span,playing=false,last=0,rate=1;
function fmt(ms){var s=Math.round(ms/1000),m=Math.floor(s/60);return m>=60?Math.floor(m/60)+" h "+(m%60)+" min":m+":"+String(s%60).padStart(2,"0")}
function upto(p){var lo=0,hi=ev.length;while(lo<hi){var mid=(lo+hi)>>1;if(ev[mid].t<=p)lo=mid+1;else hi=mid}return lo}
function draw(){var n=upto(pos),done={},cur={};for(var i=0;i<n;i++){var e=ev[i];if(e.k==="edit")e.p.forEach(function(j){done[j]=1})}
var e=ev[n-1];if(e)e.p.forEach(function(j){cur[j]=1});
for(var k in d.rows){var row=document.getElementById(d.rows[k]);if(!row)continue;row.classList.toggle("done",!!done[k]);row.classList.toggle("now",!!cur[k])}
var x=pos/span*W;head.setAttribute("x1",x);head.setAttribute("x2",x);range.value=String(pos);
now.textContent=e?fmt(e.t)+"  "+(e.k==="edit"?"edited":e.k==="read"?"read":"searched")+" "+(e.p.length?t.paths[e.p[0]]+(e.p.length>1?" +"+(e.p.length-1):""):"the folder")+(e.k==="edit"?"  +"+(e.add||0)+" \\u2212"+(e.del||0):"")+"   ("+n+" of "+ev.length+")":"Start of the session"}
function tick(ts){if(!playing)return;var dt=Math.min(250,ts-last);last=ts;pos=Math.min(span,pos+dt*Math.max(1,span/60000)*rate);
var n=upto(pos),nx=ev[n];if(nx&&(nx.t-pos)/(Math.max(1,span/60000)*rate)>1500)pos=nx.t-300*Math.max(1,span/60000)*rate;
if(pos>=span){pos=span;playing=false;play.textContent="Play"}draw();if(playing)requestAnimationFrame(tick)}
play.addEventListener("click",function(){playing=!playing;play.textContent=playing?"Pause":"Play";if(playing){if(pos>=span)pos=0;last=performance.now();requestAnimationFrame(tick)}});
speed.addEventListener("change",function(){rate=Number(speed.value)||1});
range.addEventListener("input",function(){pos=Number(range.value);draw()});
draw();
})();
`;

const sha256 = (text: string) => `'sha256-${createHash("sha256").update(text, "utf8").digest("base64")}'`;

/** The export: a whole HTML document as a string (see the module comment for what it holds). */
export function exportHtml(recap: Recap, timeline: SessionTimeline | null, options: ExportOptions = {}): string {
  const home = options.home ?? os.homedir();
  const folder = scrub(path.basename(recap.root) || recap.root, home);
  const agent = AGENT[recap.source];
  const edited = files(recap.edited, home, (f) => (f.dirty === false && recap.source !== "git" && recap.source !== "aider" ? ["committed or undone since"] : []));
  // Outside the folder: in a home folder as `~/...`, anywhere else relative to the folder
  // (`../other/x`), so no absolute path leaves the machine.
  const outside = files(recap.outside, home).map((f, i) => {
    if (!absoluteShared(f.p)) return f;
    return { ...f, p: sharedOutsidePath(recap.root, recap.outside[i]!.path, home) };
  });
  const byCommands = files(recap.byCommands?.files ?? [], home, (f) => [
    f.committed ? "committed" : "",
    f.byRule === "package-manager" ? "likely from a package manager" : f.byRule === "named" ? "named in a command" : "",
  ]);
  // Flags: files by the path shown in the tables, commands by their reason only (a command line
  // can carry anything).
  const shown = new Map<string, string>();
  recap.edited.forEach((f, i) => shown.set(f.path, edited[i]!.p));
  recap.outside.forEach((f, i) => shown.set(f.path, outside[i]!.p));
  (recap.byCommands?.files ?? []).forEach((f, i) => shown.set(f.path, byCommands[i]!.p));
  const flags = recap.attention.map((a) =>
    shown.has(a.what) ? `${shown.get(a.what)} (${scrub(a.reason, home)})` : `${plural(a.count ?? 1, "command")}: ${scrub(a.reason, home)}`,
  );

  // Timeline: scrubbed paths; each path's row in the tables, so the replay can light it.
  const rowIds = new Map<string, string>();
  [...edited, ...byCommands].forEach((r, i) => rowIds.set(r.p, `f${i}`));
  const data: ExportData = { timeline: null, rows: {} };
  if (timeline) {
    const paths = timeline.paths.map((p) => scrub(p, home));
    data.timeline = {
      start: timeline.start,
      end: timeline.end,
      paths,
      risky: timeline.risky,
      events: timeline.events.map((e) => ({ t: e.t, k: e.k as TimelineKind, p: e.p, ...(e.add ? { add: e.add } : {}), ...(e.del ? { del: e.del } : {}), ...(e.new ? { new: e.new } : {}), ...(e.more ? { more: e.more } : {}), ...(e.uncommitted ? { uncommitted: e.uncommitted } : {}) })),
      counts: timeline.counts,
      outside: timeline.outside,
      ...(timeline.cap ? { cap: timeline.cap } : {}),
    };
    paths.forEach((p, i) => {
      const id = rowIds.get(p);
      if (id) data.rows[i] = id;
    });
  }

  const total = recap.edited.reduce((t, f) => ({ add: t.add + f.added, del: t.del + f.removed }), { add: 0, del: 0 });
  const when =
    recap.start !== undefined && recap.end !== undefined
      ? `<time datetime="${iso(recap.start)}">${iso(recap.start).replace("T", " ").replace("Z", " UTC")}</time> → <time datetime="${iso(recap.end)}">${iso(recap.end).slice(11).replace("Z", " UTC")}</time> (${duration(recap.end - recap.start)})`
      : "";
  const title = recap.source === "git" ? `Changes in git in ${folder}` : `${agent} session ${scrub(recap.session.slice(0, 8), home)} in ${folder}`;
  const chips = [
    `<li>Edited <b>${recap.edited.length}</b> ${recap.edited.length === 1 ? "file" : "files"} <span class="add">+${total.add}</span> <span class="del">−${total.del}</span></li>`,
    `<li>New <b>${recap.edited.filter((f) => f.created).length}</b></li>`,
    recap.byCommands && !recap.byCommands.reason ? `<li>Changed by commands <b>${recap.byCommands.files.length}</b></li>` : "",
    `<li>Worth a look <b>${flags.length}</b></li>`,
    recap.source === "git" ? "" : `<li>Commands <b>${recap.commands}</b></li>`,
    recap.source === "claude-code" ? `<li>Files read <b>${recap.reads.files}</b></li>` : "",
    recap.outside.length ? `<li>Outside the folder <b>${recap.outside.length}</b></li>` : "",
  ].filter(Boolean);
  const replay = data.timeline
    ? `<section aria-labelledby="h-replay"><h2 id="h-replay">Replay</h2><div class="replay">
<svg id="track" class="track" viewBox="0 0 1000 56" preserveAspectRatio="none" role="img" aria-label="${esc(`${plural(data.timeline.events.length, "touch", "touches")} over ${duration(data.timeline.end - data.timeline.start)}: edits above the line, reads and searches below, flagged edits in red`)}"></svg>
<div class="controls js-only"><button id="play" type="button">Play</button><label>Speed <select id="speed"><option value="1">1×</option><option value="4">4×</option><option value="16">16×</option></select></label><input id="pos" type="range" min="0" step="1" aria-label="Position in the session"></div>
<p id="now" class="note" aria-live="polite">${esc(`${plural(data.timeline.events.length, "touch", "touches")} in time order${data.timeline.cap ? " (every edit, the rest sampled)" : ""}. The timeline plays with JavaScript on.`)}</p></div></section>`
    : `<section><h2>Replay</h2><p class="note">No timeline: nothing in this folder has a time in the session.</p></section>`;
  const shared = sharedReview(recap, home);
  const checklist = shared.items.length
    ? `<section aria-labelledby="h-review"><h2 id="h-review">${esc(`Before you trust it (${reviewCounts(shared.review)})`)}</h2><ul class="review">${shared.items
        .map((i) => `<li><span class="st st-${i.status}">${STATUS_WORDS[i.status]}</span> <b>${esc(i.label)}</b>: ${esc(i.detail)}${i.files.length && !i.detail.includes(i.files[0]!) ? `<span class="files path">${esc(i.files.slice(0, 8).join(", ") + (i.files.length > 8 ? `, +${i.files.length - 8} more` : ""))}</span>` : ""}</li>`)
        .join("")}</ul></section>`
    : "";
  const json = JSON.stringify(data).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  const csp = `default-src 'none'; script-src ${sha256(SCRIPT)}; style-src ${sha256(STYLE)}; img-src data:; base-uri 'none'; form-action 'none'`;
  const made = iso(options.now ?? Date.now());
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="vibe-atlas${options.version ? ` ${esc(options.version)}` : ""}">
<title>${esc(title)}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<h1>${esc(title)}</h1>
<p class="sub">${when}${recap.toolCalls ? `${when ? " · " : ""}${plural(recap.toolCalls, "tool call")}` : ""}${recap.subagents ? ` incl. ${plural(recap.subagents, "sub-agent")}` : ""}${recap.failedEdits ? ` · ${plural(recap.failedEdits, "edit")} failed` : ""}</p>
<ul class="chips">${chips.join("")}</ul>
${checklist}
${flags.length ? `<section aria-labelledby="h-flags"><h2 id="h-flags">Worth a look</h2><ul class="flags">${flags.map((f) => `<li>${esc(f)}</li>`).join("")}</ul></section>` : ""}
${replay}
${table("h-edited", recap.source === "git" ? "Changed files" : "Edited files", edited, rowIds)}
${table("h-commands", "Changed by shell commands, not by edit tools (from git)", byCommands, rowIds)}
${recap.byCommands && byCommands.length ? `<p class="note">Git cannot tell who changed a file: a person or another program working at the same time shows up here too.${recap.byCommands.files.some((f) => !f.committed && !f.created && !f.deleted) ? " Line counts are git's, against the last commit: they include any change a file already had, uncommitted, before the session." : ""}</p>` : ""}
${recap.byCommands && !recap.byCommands.reason && commitsText(recap.byCommands) ? `<p class="note">${esc(commitsText(recap.byCommands).trim())}</p>` : ""}
${recap.byCommands?.unsure?.length ? `<p class="note">${esc(`Not listed: ${plural(recap.byCommands.unsure.length, "deleted file")} no command of the session names; a deleted file has no time, so it may have been deleted before the session.`)}</p>` : ""}
${table("h-outside", "Outside this folder", outside, new Map())}
<footer>Made with <code>vibe-atlas recap --export</code> on ${made.slice(0, 10)}. Paths, counts, flags and times only: no prompts, file contents or command lines; secrets masked; the home folder written ~. This file loads nothing from the network.</footer>
</main>
<script type="application/json" id="data">${json}</script>
<script>${SCRIPT}</script>
</body>
</html>
`;
}
