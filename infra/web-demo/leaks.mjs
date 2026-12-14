/**
 * Finds absolute local paths in text that is about to be published (the demo page and its data).
 *
 * A path counts when `/Users/`, `/home/`, `/root/`, `/private/var/`, `/var/folders/` or `/tmp/`
 * starts a path: at the start of the text or after a character that cannot be part of a path
 * name (a quote, space, `=`, `(`...). So `"/Users/me/x"` is a leak, while a repository-relative
 * `packages/app/pages/home/x.ts` is not. A Windows drive path (`C:\Users\`) counts too.
 * Returns the matches, empty when the text is clean.
 */
const POSIX = /(?<![\w.@~+-])\/(?:Users|home|root|private\/var|var\/folders|tmp)\/[^\s"'`<>)]*/g;
const WINDOWS = /\b[A-Za-z]:\\(?:Users|Documents and Settings)\\[^\s"'`<>)]*/g;

export function findLocalPaths(text, extra = []) {
  const found = [...(text.match(POSIX) ?? []), ...(text.match(WINDOWS) ?? [])];
  for (const needle of extra) if (needle && text.includes(needle)) found.push(needle);
  return found;
}
