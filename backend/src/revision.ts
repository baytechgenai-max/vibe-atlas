/**
 * Change detection for the view's polls. Each reply carries a revision; a poll that sends it back
 * (`since` over MCP, `If-None-Match` over HTTP) gets a tiny "not modified" answer while nothing
 * changed, instead of the same highlights or map again.
 *
 * A map revision has two parts, `<files>.<highlights>`:
 * - `files` hashes everything a scan produced except its timestamp, so a rescan that finds the
 *   same tree keeps its revision, and a restarted server agrees with its clients;
 * - `highlights` is a store-wide counter behind a per-process id, bumped on every highlight
 *   change. A restarted server never repeats a revision it gave out, and two directories never
 *   share one.
 */
import { createHash } from "node:crypto";
import type { AtlasSnapshot } from "./types.ts";

/** A content hash of a scan, without its time or highlights. */
export function filesRevision(snapshot: AtlasSnapshot): string {
  const { name, root, git, totals, languages, files } = snapshot;
  return createHash("sha1").update(JSON.stringify([name, root, git, totals, languages, files])).digest("base64url").slice(0, 16);
}

export { mapRevision, splitMapRevision } from "./revision-format.ts";

/** A strong ETag for a revision (revisions contain no quotes). */
export function etagOf(rev: string): string {
  return `"${rev}"`;
}

/** True when an `If-None-Match` header names `rev` (a list, a weak tag or `*` included). */
export function etagMatches(header: string | undefined, rev: string): boolean {
  if (!header) return false;
  return header.split(",").some((tag) => {
    const t = tag.trim();
    return t === "*" || t.replace(/^W\//, "") === etagOf(rev);
  });
}
