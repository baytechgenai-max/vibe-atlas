# Demo clip: shot list and script (≤15 s)

D4 item 2: a clip of 15 seconds or less, recorded from a **real** agent session (not the web demo's
replay). It is the first thing people see on X, Reddit and the README, so it has one job: in the
first 3 seconds, show a map lighting up while an agent works.

## Setup (10 minutes)

- A well-known public repository the audience recognises, cloned fresh (no private code on
  screen). Medium size works best: 500–3,000 files, so tiles are big enough to read. Good
  candidates: `anomalyco/opencode` (formerly `sst/opencode`), `vercel/next.js` examples folder, `excalidraw/excalidraw`.
- Screen 1920×1080 or a 1600×900 window. Dark theme for both (`&theme=dark`), large font in the
  terminal (18 pt+).
- Left half: the agent in a terminal (Claude Code reads best; any agent works). Right half: the map
  from `vibe-atlas open .` with `&color=churn&focus=<the folder the task touches>` added to the
  link, so the tiles involved are large.
- Optional: the Claude Code hook (`code/claude-hook/`) so the pulses carry the tool name.
- A task that touches 4–8 files in one area and runs tests, prepared and tried once beforehand so
  the run is predictable, e.g. "add a `--json` flag to the X command and a test".
- Hide notifications, the dock, bookmarks bar, personal names in the prompt and the path bar.
- Record with macOS screen recording (Cmd+Shift+5) at full frame rate.

## Shot list

| Time | On screen | Why |
|---|---|---|
| 0.0–1.0 s | The map already drawn, the prompt already typed in the terminal; Enter pressed. | No title card: the product is the first frame |
| 1.0–5.0 s | The agent reads: 2–3 tiles pulse in one folder. | The "it sees what the agent does" moment |
| 5.0–10.0 s | The agent edits: tiles pulse again, a test file lights up, the legend chips update. | The whoa: the change spreading across the map |
| 10.0–12.5 s | Cut or zoom to the map only: the touched tiles still glowing as they fade. | Lets the eye land |
| 12.5–15.0 s | End card over the map: **Watch your AI agent work on a live map of your codebase** and `npx -y vibe-atlas open .` (only after the 0.1.0 npm release; until then `github.com/…/vibe-atlas`) | The one thing to remember |

Speed up the middle (2–4×) if the agent is slow; keep the first second at real speed. No music
needed (most people watch muted). Captions are not needed: the end card carries the words.

## Export

- MP4 (H.264, 1280×720, ≤8 MB) for X and Reddit.
- GIF for the README (960 px wide, ≤5 MB), same ffmpeg recipe as `infra/scripts/record-demo.mjs`:

  ```sh
  ffmpeg -i clip.mov -vf "fps=10,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer" docs/assets/demo-clip.gif
  ```

- Then swap the README hero (`docs/assets/web-demo.gif` → the real clip) and delete the
  `TODO(owner, D4)` line under it. Keep the web demo link: it is the "try it" path. (Done
  2026-12-15 with the clip below.)

## While recording, note for D4 item 1

Which agent and version, which repository and commit, whether anything flickered or lagged, and
the CPU load of `vibe-atlas` during the run (Activity Monitor). Put it in `logs/` with the date.

## How the current clip was made

`docs/assets/demo-real.mp4` (14.2 s, 1280×720, H.264, no audio, 668 KB) and
`docs/assets/demo-real.gif` (960 px, 10 fps, 1.96 MB) are the README hero since 2026-12-15
(second take, after the pulse redesign: `logs/2026-12-15-visible-pulse.md`). They show the whole
map, never zoomed, so this is the map-only variant of the shot list above. The first take (on
excalidraw, zoomed 2.8× on churn colors because the old thin outline did not read at full size)
is described in `logs/2026-12-15-real-clip.md`.

- **Repository:** a fresh clone of [`facebook/react`](https://github.com/facebook/react) (MIT) at
  `7e9ed6e`, cloned with `--shallow-since=2026-09-01`. 7,324 files. The clone sat in a neutral
  temp folder; the page shows only the folder's name (`react`). Between takes the clone was reset
  with `git checkout -- .` and the new file removed.
- **Map:** `node backend/dist/index.js open . --companion-port 4391 --max-files 8000` (so every
  file is drawn and no note bar shows) from a build of this branch; link + `&theme=dark`, colored
  by language (the default). Live mode only; no Claude Code hook, so the chips read "Changed".
- **Agent:** Claude (a Claude Code subagent), with its own Write and Edit tools while the page was
  recorded: a new `packages/shared/__tests__/shallowEqual-test.js` (four cases: `Object.is` on
  `NaN` and `±0`, one level deep, same own keys, non-objects), and comments on the `Object.is`
  semantics in `packages/shared/shallowEqual.js` and `objectIs.js`, at the two `shallowEqual`
  call sites in `packages/react-reconciler/src/` (`ReactFiberClassComponent.js`,
  `ReactFiberBeginWork.js`) and in
  `packages/react-dom-bindings/src/events/plugins/SelectEventPlugin.js`. The test was not run (it
  needs React's full Jest setup). The change was thrown away with the clone.
- **Recording:** [`infra/scripts/record-clip.mjs`](../../infra/scripts/record-clip.mjs): the
  installed Chrome, headless, own temp profile, Playwright `recordVideo` at 1280×720, until a
  `STOP` file appears. The writes landed 10.1 s to 25.8 s into the 46 s recording.
- **Cut:** `SPEED=2 CROP=none sh infra/scripts/cut-clip.sh session.webm docs/assets 7.5 9.6 27.2
  "real agent session on facebook/react"`: 2 s of the whole map at real speed, 9.6–27.2 s at 2×
  (whole map, caption "· 2x"), 1.2 s at 2×, and a 2.2 s end card. The end card's last line is
  `github.com/…/vibe-atlas` while the package is unpublished; `PUBLISHED=1` puts back
  `npx -y vibe-atlas open .` (or set `END_LINE`). Frames of the MP4 and the GIF were checked by
  eye: pulses visible at 960 px, no local path, user name or other private text on screen, no
  local path in the file metadata.
- **Takes:** five. In the first, a one-line edit swapped two near-equal folders and the whole map
  jumped under the pulses; in the next three, the squarified rows flipped (a nearly square
  `packages/` box, then the legend gaining a row of chips). Fixed in the view before the fifth
  take (`key_decisions/2026-12-15-visible-pulse.md`, "Layout stays put").
- **Notes for D4 item 1:** no flicker or lag seen in the fifth take. The `vibe-atlas` process used
  1.7 s of CPU over about 16 minutes on react (scan, live watcher, one recording and several
  idle tabs) and 106 MB RSS, on a machine with a load average of 25–40. (First take, on
  excalidraw: 0.66 s in about 6 minutes, 88 MB.)
- **Not in this clip:** the terminal half, the hook's tool labels, and blue "reading" pulses
  (live mode only sees writes; reads show only when an agent calls `highlight_files`). A
  split-screen take with the terminal is still the owner's to record if wanted, with the
  recipe above.
