/**
 * Wording for the view's live region (`#live`). Pure strings, no DOM, so the announcements are
 * unit-tested in the offline suite.
 */

/** A count as live-region words: "1 file matches", "1,234 files match", or "no files match". */
function matchCount(matches: number): string {
  if (matches === 0) return "no files match";
  return `${matches.toLocaleString("en-US")} ${matches === 1 ? "file matches" : "files match"}`;
}

/**
 * What `#live` says after a language chip toggles: the language now set (or none) and how many
 * files it leaves on screen, with any search query still filtering named rather than calling the
 * result "all files".
 */
export function languageFilterAnnouncement(language: string | null, query: string, matches: number): string {
  const text = query.trim();
  const count = matchCount(matches);
  if (!language) {
    if (!text) return "Showing all files.";
    return `Showing files matching "${text}": ${count}.`;
  }
  return `Showing only ${language}${text ? ` matching "${text}"` : ""}: ${count}.`;
}
