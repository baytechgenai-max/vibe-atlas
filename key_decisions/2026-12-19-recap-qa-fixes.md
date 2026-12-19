# 2026-12-19 — recap QA fixes: deletions need evidence, patches need apply_patch

Status: decided by Claude (round 4, fixer F4) for the owner; review pending. Revises points 1 and
4 of `2026-12-19-recap-commands-and-codex.md`. Source: the independent QA pass of the same day
(bugs A to D in its Vibe Atlas section).

## Context

The QA pass found that "changed by commands" listed files that the session did not change:

- files with non-ASCII names, because git quoted them (`"src/\346\226\207.ts"`), so they matched
  no edit and had no file time (bug A);
- a file deleted two hours before the session, because a deleted file's folder time stood in for
  its own, and the agent's own new file in the same folder moved that time into the window (bug B);
- a file named in an example patch that a Codex command wrote into a document (bug C).

It also found that a file already uncommitted before the session and changed again during it
shows its whole diff against the last commit.

## Decision

1. **Every git call of the recap path uses `core.quotepath=off`**, as the scanner already did, and
   the parsers unquote what git still quotes (tab, newline, double quote, backslash). That covers
   runners passed in by tests or other callers too.
2. **An uncommitted deletion is listed only with evidence from the transcript.** Git has no time
   for a deleted file, and its folder's time is moved by anything else written there. So a
   deletion whose folder changed during or after the session is listed only when a command of the
   session names it: its path or name, a folder above it in a recursive `rm` / `git rm -r`, or a
   glob in an `rm` that matches it. Otherwise it is left out and named in the closing note as
   uncertain (`byCommands.unsure` in `--json`); a deletion whose folder has not changed since
   before the session still counts as "before". A deletion in a commit made in the window has
   the commit's time and is still listed. The `sessions` count follows the same rule.
   Trade-off: a deletion made by a command that does not name the file (`git checkout other`, a
   clean script) is now uncertain rather than listed. We prefer saying "uncertain" to blaming the
   session for something that may predate it.
3. **Line counts stay git's, said plainly.** Splitting a diff into before and during the session
   would need a snapshot of the file from when the session began, which does not exist after the
   fact. The text and the export say that the counts are against the last commit and include any
   change a file already had before the session.
4. **A Codex envelope is an edit only as `apply_patch`'s input:** the `apply_patch` tool; an
   argument list whose first word is `apply_patch`; in a shell command, an envelope right after
   `apply_patch <<'EOF'` (newline escaped or not) or an opening quote; in a script, an envelope
   outside its `cmd` strings when the script calls `apply_patch(`. A heredoc or `printf` that
   writes a patch into a file is a command; git shows the file it wrote. Not handled: a patch
   piped in (`cat p | apply_patch`), which Codex does not write in the rollouts seen so far.
5. **The export's home scrub stops at a path boundary**, so a neighbouring user's folder is
   written `~/x` by the generic rule, not `~by/x`.
6. **Titles are described as they are:** the agent's own or made from the edits, not the prompt,
   but an agent's title can paraphrase the prompt. The export carries neither.
