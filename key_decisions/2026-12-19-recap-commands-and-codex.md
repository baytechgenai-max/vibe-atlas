# 2026-12-19 — recap: files changed by shell commands, and Codex sessions

Status: decided by Claude (round 4, builder T1) for the owner; review pending. Revises points 2
and 3 of `2026-12-17-session-recap.md`.

## Context

The 12-17 recap read Claude Code transcripts only and counted shell commands without naming the
files they changed. `reviews/2026-12-17-hexagon.md` lists both under "Still weak". Since then
Claude Code's `/diff` shows a session's changes per repository, so the plain "what changed" is
answered by the host; what the recap still adds is attribution and review (what the agent did
with its tools versus its commands, what deserves a look) and other agents.

## Decision

1. **Files changed by commands come from git, not from parsing commands.** In a git folder the
   recap lists the files git shows changed during the session's time window that no edit tool
   touched: uncommitted files whose file time falls in the window, and files in commits made in
   it. The window is the first to the last tool call, 60 s before and 120 s after allowed for
   clocks and slow writes. Uncommitted files last written before the window or after it are left
   out and counted in the text. A deleted file's folder time stands in for its own.
2. **Attribution is shown only when there is evidence:** the first command of the session that
   names the file (its path, or a file name of 4+ characters), or, for a manifest or lockfile, a
   package-manager command (`npm install`, `pip install`, `cargo add`, ...), labelled "likely
   from". The snippet goes through the same masking as risky commands. The same risk rules flag
   the files ("dependencies; changed by a command").
3. **Say the limit in the output:** git cannot tell who changed a file; a person or another program
   working at the same time is listed too. Outside git, or with no times in the transcript, the
   text says why nothing is listed.
4. **Codex is read from its rollouts.** Sessions are found under `$CODEX_HOME/sessions` by the
   `cwd` on each file's first line (the folder or one inside it), sub-agents by
   `parent_thread_id`. Edits come from `apply_patch` envelopes found in every string of every tool
   call (custom tool input, function arguments, shell argument lists, heredocs, script string
   literals with escaped newlines), not from one known field, because the Codex versions and
   surfaces put them in different places. An envelope starts only where `*** Begin Patch` opens
   a line or a string, so a patch that adds a file holding a patch counts once. A result saying
   `apply_patch verification failed` (or a non-zero exit for a call that only applies a patch)
   marks the edit failed: Codex verifies the whole patch before writing. `FileChange` events are
   used only when a session has no envelopes, so nothing counts twice.
5. **`recap` reads the newest session of either agent** in the folder; `--agent claude|codex`
   (and `agent` on `session_recap`) picks one. A transcript given by path is recognized by its
   first line.

## Alternatives not taken

- **Parse each command for the files it writes** (`sed -i x`, `> file`, `mv a b`): wrong often
  enough to mislead (globs, scripts, package managers, formatters), and blind to what a script
  does. Used only as evidence for the "named in" hint, never to decide what is listed.
- **Snapshot the tree when a session starts** (a hook) or **watch the files** (live mode): exact,
  but needs something running during the session; the recap's point is that it works after the
  fact. Live mode remains the exact path while it runs.
- **Codex: read only the `FileChange` events.** Present in the sessions on this machine, but they
  are an app-server event stream, not the patch the model wrote, and older CLI rollouts may not
  carry them; the envelope is what the model sends in every Codex tool-call shape we know of
  (only the `exec` script shape is confirmed on real data here). Both are read; envelopes win.
- **Ask which agent every time:** the newest session of either is what a person means by "the
  last session here" almost always; the flag covers the rest.
