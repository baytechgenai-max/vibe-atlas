import { scanNotes } from "./scan-notes.ts";
import { FLAG_BINARY, type AtlasSnapshot, type AtlasSummary, type Highlight, type Hotspot } from "./types.ts";

/** Lockfiles are large and change often, but they are never where the work is. */
const LOCKFILE = /(^|\/)(bun\.lockb?|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|Cargo\.lock|poetry\.lock|uv\.lock|go\.sum|composer\.lock|Gemfile\.lock)$/;

/** Vendored, generated and build output: large and churny, but nobody edits it by hand. */
const NOT_HAND_WRITTEN =
  /(^|\/)(dist|build|out|vendor|third_party|third-party|generated|__generated__|coverage|public\/assets)\/|\.(min|bundle|chunk)\.(js|css)$/i;

/** Share of lines per top-level directory, largest first. Root files group as "(root)". */
export function topDirectories(snapshot: AtlasSnapshot, limit = 6): { name: string; lines: number; share: number }[] {
  const byDir = new Map<string, number>();
  for (const f of snapshot.files) {
    const cut = f[0].indexOf("/");
    const name = cut < 0 ? "(root)" : f[0].slice(0, cut);
    byDir.set(name, (byDir.get(name) ?? 0) + f[1]);
  }
  const total = snapshot.totals.lines || 1;
  return [...byDir.entries()]
    .map(([name, lines]) => ({ name, lines, share: lines / total }))
    .sort((a, b) => b.lines - a.lines || (a.name < b.name ? -1 : 1))
    .slice(0, limit);
}

/**
 * Ranks files by how risky they are to change: large files that change often.
 *
 * score = (churn / maxChurn) * sqrt(lines / maxLines), in 0..1. Without git
 * history every churn is zero, so the ranking falls back to size alone.
 */
export function rankHotspots(snapshot: AtlasSnapshot, limit = 10): Hotspot[] {
  const candidates = snapshot.files.filter(
    (f) => !(f[6] & FLAG_BINARY) && f[1] > 0 && !LOCKFILE.test(f[0]) && !NOT_HAND_WRITTEN.test(f[0]),
  );
  if (candidates.length === 0) return [];

  let maxChurn = 0;
  let maxLines = 1;
  for (const f of candidates) {
    if (f[4] > maxChurn) maxChurn = f[4];
    if (f[1] > maxLines) maxLines = f[1];
  }
  const scored = candidates.map((f): Hotspot => {
    // Square root, not log: a 60-line manifest bumped on every release must rank below real code.
    const size = Math.sqrt(f[1] / maxLines);
    const score = maxChurn > 0 ? (f[4] / maxChurn) * size : size;
    return {
      path: f[0],
      lines: f[1],
      churn: f[4],
      score: Math.round(score * 1000) / 1000,
      language: snapshot.languages[f[3]]?.name ?? "Other",
    };
  });

  scored.sort((a, b) => b.score - a.score || b.lines - a.lines || (a.path < b.path ? -1 : 1));
  const withSignal = maxChurn > 0 ? scored.filter((h) => h.churn > 0) : scored;
  return withSignal.slice(0, Math.max(0, limit));
}

/**
 * Highlights the model-facing summary repeats, newest first. The store keeps up to 200, each with
 * a 280-character note; listing them all made every `highlight_files` and `show_atlas` result
 * ~21k tokens on a 100k-file repo (measured 2026-12-11). The map itself still shows every one.
 */
export const SUMMARY_HIGHLIGHTS = 8;
/** Notes in the summary are cut to this many characters; the map's detail panel has the full note. */
export const SUMMARY_NOTE_CHARS = 80;

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Builds the compact summary the model reads; the full file list stays out of its context. */
export function summarize(snapshot: AtlasSnapshot, hotspotLimit = 8, browserUrl?: string): AtlasSummary {
  const byLanguage = new Map<number, { lines: number; files: number }>();
  for (const f of snapshot.files) {
    const entry = byLanguage.get(f[3]) ?? { lines: 0, files: 0 };
    entry.lines += f[1];
    entry.files += 1;
    byLanguage.set(f[3], entry);
  }
  const totalLines = snapshot.totals.lines || 1;
  const topLanguages = [...byLanguage.entries()]
    .map(([index, v]) => ({
      language: snapshot.languages[index]?.name ?? "Other",
      lines: v.lines,
      files: v.files,
      share: Math.round((v.lines / totalLines) * 1000) / 1000,
    }))
    .sort((a, b) => b.lines - a.lines || b.files - a.files)
    .slice(0, 6);

  // Live-mode pulses (`changed`) and the hook's reads (`live`) are for the view only: the model
  // already knows what it edited and read, and a busy session must not grow its tool replies
  // (see `live-watch.ts`).
  const agentHighlights = snapshot.highlights.filter((h) => h.kind !== "changed" && !h.live);
  return {
    name: snapshot.name,
    root: snapshot.root,
    branch: snapshot.git.branch,
    totals: snapshot.totals,
    git: {
      isRepo: snapshot.git.isRepo,
      shallow: snapshot.git.shallow ?? false,
      churnDays: snapshot.git.churnDays,
      commitsScanned: snapshot.git.commitsScanned,
    },
    topLanguages,
    directories: topDirectories(snapshot),
    hotspots: rankHotspots(snapshot, hotspotLimit),
    // The store appends, so the newest highlights are last; the summary lists them newest first.
    highlights: agentHighlights
      .slice(-SUMMARY_HIGHLIGHTS)
      .reverse()
      .map((h) => (h.note ? { ...h, note: clip(h.note, SUMMARY_NOTE_CHARS) } : h)),
    highlightCount: agentHighlights.length,
    browserUrl,
  };
}

/** Renders a summary as short plain text for hosts and models that only read text. */
export function summaryText(summary: AtlasSummary): string {
  const t = summary.totals;
  const plural = (count: number, word: string): string => `${count.toLocaleString("en-US")} ${word}${count === 1 ? "" : "s"}`;
  const lines: string[] = [];
  lines.push(
    `Vibe Atlas for ${summary.name}${summary.branch ? ` (${summary.branch})` : ""}: ` +
      `${plural(t.files, "file")}, ${plural(t.lines, "line")}` +
      (t.dirty ? `, ${t.dirty} with uncommitted changes` : "") +
      ".",
  );
  if (summary.topLanguages.length > 0) {
    lines.push(
      "Languages: " +
        summary.topLanguages.map((l) => `${l.language} ${Math.round(l.share * 100)}%`).join(", ") +
        ".",
    );
  }
  if (summary.git.shallow && summary.git.commitsScanned > 0) {
    lines.push(`Note: shallow clone, so churn only counts the ${plural(summary.git.commitsScanned, "fetched commit")}.`);
  }
  for (const note of scanNotes(t)) lines.push(`Note: ${note}`);
  if (summary.directories.length > 0) {
    lines.push("Structure (share of lines):");
    for (const dir of summary.directories) {
      const filled = Math.max(1, Math.round(dir.share * 10));
      lines.push(`  ${dir.name.padEnd(14).slice(0, 14)} ${"█".repeat(filled).padEnd(10, "·")} ${Math.round(dir.share * 100)}%`);
    }
  }
  if (summary.hotspots.length > 0) {
    const hasChurn = summary.hotspots.some((h) => h.churn > 0);
    lines.push(hasChurn ? "Hotspots (large files that change often):" : "Largest files (no recent git history to rank by):");
    for (const h of summary.hotspots) {
      lines.push(`- ${h.path} — ${plural(h.lines, "line")}` + (hasChurn ? `, ${plural(h.churn, "recent commit")}` : ""));
    }
  }
  if (summary.highlights.length > 0) {
    lines.push("Highlighted on the map:");
    for (const h of summary.highlights) lines.push(`- [${h.kind}] ${h.path}${h.note ? ` — ${h.note}` : ""}`);
    const more = (summary.highlightCount ?? summary.highlights.length) - summary.highlights.length;
    if (more > 0) lines.push(`- …and ${plural(more, "older highlight")} (all are shown on the map).`);
  }
  if (summary.browserUrl) lines.push(`Open the interactive map in a browser: ${summary.browserUrl}`);
  return lines.join("\n");
}

/** What a `highlight_files` call tells the model: what it marked, and where the map is. */
export interface HighlightReply {
  name: string;
  root: string;
  /** This call's highlights as stored (canonical paths), newest first, notes shortened; at most {@link SUMMARY_HIGHLIGHTS}. */
  highlighted: Highlight[];
  /** How many files this call marked. */
  highlightedCount: number;
  /** How many highlights the map holds now, this call's included. */
  highlightCount: number;
  /** The call cleared the map first (`replace`). */
  replaced: boolean;
  browserUrl?: string;
}

/**
 * The short reply to `highlight_files`. It used to repeat the whole `show_atlas` summary (size,
 * languages, structure, hotspots: ~400 tokens on a typical repository) on every call, and an
 * agent calls it often. The model asked for a summary once; this says what changed on the map.
 */
export function highlightReply(input: {
  snapshot: Pick<AtlasSnapshot, "name" | "root">;
  /** This call's highlights, oldest first (as the store appends them). */
  added: readonly Highlight[];
  total: number;
  replaced: boolean;
  browserUrl?: string;
}): HighlightReply {
  return {
    name: input.snapshot.name,
    root: input.snapshot.root,
    highlighted: input.added
      .slice(-SUMMARY_HIGHLIGHTS)
      .reverse()
      .map((h) => (h.note ? { ...h, note: clip(h.note, SUMMARY_NOTE_CHARS) } : h)),
    highlightedCount: input.added.length,
    highlightCount: input.total,
    replaced: input.replaced,
    browserUrl: input.browserUrl,
  };
}

export function highlightReplyText(reply: HighlightReply): string {
  const plural = (count: number, word: string): string => `${count.toLocaleString("en-US")} ${word}${count === 1 ? "" : "s"}`;
  const lines: string[] = [];
  if (reply.highlightedCount === 0) {
    lines.push(reply.replaced ? `Cleared the highlights on the map of ${reply.name}.` : `Nothing new highlighted on the map of ${reply.name}.`);
  } else {
    lines.push(`Highlighted ${plural(reply.highlightedCount, "file")} on the map of ${reply.name}:`);
    for (const h of reply.highlighted) lines.push(`- [${h.kind}] ${h.path}${h.note ? ` — ${h.note}` : ""}`);
    const more = reply.highlightedCount - reply.highlighted.length;
    if (more > 0) lines.push(`- …and ${more.toLocaleString("en-US")} more (all are shown on the map).`);
  }
  if (reply.highlightCount > reply.highlightedCount) lines.push(`${plural(reply.highlightCount, "highlight")} on the map in all.`);
  if (reply.browserUrl) lines.push(`Open the interactive map in a browser: ${reply.browserUrl}`);
  lines.push("For the codebase summary (size, languages, hotspots), call show_atlas.");
  return lines.join("\n");
}
