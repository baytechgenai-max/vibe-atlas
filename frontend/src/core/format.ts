/// <reference lib="dom" />

/** Formats a number with US thousands separators; fractions are shown as-is, not rounded. */
export const num = (n: number): string => n.toLocaleString("en-US");

/** Formats a byte count as B, KB or MB with one decimal for the larger units. */
export function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** Buckets the distance between a unix-seconds timestamp and `nowMs` into Today, Yesterday, days, months or years. */
export function ago(unixSeconds: number, nowMs: number): string {
  const days = Math.max(0, Math.floor((nowMs / 1000 - unixSeconds) / 86400));
  if (days < 1) return "Today";
  if (days < 2) return "Yesterday";
  if (days < 60) return `${days} days ago`;
  if (days < 730) return `${Math.round(days / 30)} months ago`;
  return `${Math.round(days / 365)} years ago`;
}

/** Creates a `<div>` with the given class and text, for tooltip and panel rows. */
export function div(className: string, text: string): HTMLDivElement {
  const node = document.createElement("div");
  node.className = className;
  node.textContent = text;
  return node;
}
