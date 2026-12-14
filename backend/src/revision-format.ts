/**
 * The shape of a map revision, `<files>.<highlights>`, shared by the server and the view. Pure
 * string handling with no Node imports, so the browser bundle can use it too (see `revision.ts`
 * for what each part means).
 *
 * The highlights part of a map revision is the same revision a highlight poll returns for that
 * directory. A view that has just read the map therefore knows its highlight revision as well,
 * and its next highlight poll can be "not modified" instead of the full list again.
 */

export function mapRevision(files: string, highlights: string): string {
  return `${files}.${highlights}`;
}

/** The two parts of a map revision a client sent back; empty strings when it is malformed. */
export function splitMapRevision(rev: string | undefined): { files: string; highlights: string } {
  const dot = rev?.indexOf(".") ?? -1;
  if (!rev || dot <= 0) return { files: "", highlights: "" };
  return { files: rev.slice(0, dot), highlights: rev.slice(dot + 1) };
}
