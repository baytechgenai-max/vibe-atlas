# 2026-12-20 round 6c: the web demo shows the recap

**Why.** Independent QA, acting as a stranger: the README now leads with `recap` ("what changed and
what to check before you trust it"), but https://vibe-atlas.pages.dev/ only replayed the live map.
A visitor who followed the README to the demo never saw the feature they were sold.

**What changed.**
- `infra/web-demo/session.json`: the ten steps that are tool calls carry a `call` (Read, Grep with
  its pattern, Edit with its added and removed line counts, Bash with command, exit code and the
  test runner's closing lines). The replay itself is unchanged.
- `infra/web-demo/transcript.mjs` (new, no imports): `validateCalls` and `transcriptFromSession`,
  which writes the calls as a Claude Code transcript (the person's message, `tool_use`,
  `tool_result`, `toolUseResult` with a `structuredPatch` of that many lines).
- `infra/scripts/build-web-demo.mjs`: loads the recap code (`session-recap.ts`, `session-review.ts`,
  `recap-export.ts`; bun imports the TypeScript, Node bundles it with the backend's esbuild into a
  temp file), parses the transcript, builds the recap and the review, and calls `exportHtml`. The
  page's Recap panel takes the "Before you trust it" `<section>` from that export verbatim, plus
  what changed by area (the recap's `areas`, files below each) and the check runs with outcomes.
  The panel opens by itself 1.5 s after the first loop's last step, from the Recap buttons (intro,
  replay box), or with `?recap=open`; `?recap=off` and a close remembered in `localStorage` stop
  the automatic opening. The build refuses a session whose calls cannot be recapped.
- The opencode repository moved: links and labels now say `anomalyco/opencode` (formerly
  `sst/opencode`). This machine has no network; the move rests on the QA's observed redirect and an
  OpenCode pull-request link under `anomalyco/opencode` in an earlier fetched page.
- STATUS.md no longer names an internal planning path.

**What a visitor sees.** The map replays the session as before (18 s). Then a panel slides in on
the right: "What the agent changed, and what to check before you trust it"; 3 files edited, +37 −10
lines, 4 files read, 2 shell commands, 10 tool calls; by area `session/` (compaction.ts +16 −8, 2
edits; message-v2.ts +9 −2) and `config/` (config.ts +12 −0); Before you trust it (1 to look at, 4
fine): OK tests passed after the last code edit, **Look** no test file changed with 3 code files,
OK stayed in the folder, OK no sensitive files, OK no risky commands, Note 1 command exited with an
error; the test runs (failed at 0:12, passed at 0:15); the three `recap` commands to run at home.

**Gates** (from `~/.cache`, Node 24.22.0, bun 1.3.14): `bun run test` 854 pass, 1 skip, 0 fail
(53 files; main 847); `bun run typecheck` clean; `node infra/scripts/build-web-demo.mjs` 850.7 KB,
byte-identical to the bun build; `web-demo.test.ts` 21/21 (2 new fail on main's build script);
`web-demo-check.mjs --serve infra/web-demo/dist` 24/24 (main's build fails 6 of the 7 new checks);
390x844 and `theme=dark`, both with `?recap=open`: 17/17.
