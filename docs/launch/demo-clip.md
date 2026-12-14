# Demo clip: shot list and script (≤15 s)

D4 item 2: a clip of 15 seconds or less, recorded from a **real** agent session (not the web demo's
replay). It is the first thing people see on X, Reddit and the README, so it has one job: in the
first 3 seconds, show a map lighting up while an agent works.

## Setup (10 minutes)

- A well-known public repository the audience recognises, cloned fresh (no private code on
  screen). Medium size works best: 500–3,000 files, so tiles are big enough to read. Good
  candidates: `sst/opencode`, `vercel/next.js` examples folder, `excalidraw/excalidraw`.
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
| 12.5–15.0 s | End card over the map: **Watch your AI agent work on a live map of your codebase** and `npx -y vibe-atlas open .` | The one thing to remember |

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

`docs/assets/demo-real.mp4` (14.7 s, 1280×720, H.264, no audio, 385 KB) and
`docs/assets/demo-real.gif` (960 px, 10 fps, 2.2 MB) are the README hero since 2026-12-15. They
show the map only (no terminal), so this is the map-only variant of the shot list above.

- **Repository:** a fresh clone of [`excalidraw/excalidraw`](https://github.com/excalidraw/excalidraw)
  (MIT) at `3eeb602`, cloned with `--shallow-since=2026-06-01` so the churn colors are real (a
  `--depth 1` clone makes every file look hot). 1,469 files. The clone sat in a neutral temp
  folder; the page shows only the folder's name (`excalidraw`).
- **Map:** `node backend/dist/index.js open . --companion-port 4391` from a build of this branch;
  link + `&theme=dark&color=churn`. Live mode only (file events); the Claude Code hook was not
  used, so the chips read "Changed", not the tool name.
- **Agent:** Claude (a Claude Code subagent), making the change with its own Edit and Write tools
  while the page was recorded: a new `snapAngle` / `snapAngleDown` in
  `packages/math/src/angle.ts`, a new `packages/math/tests/angle.test.ts`, the three hand-written
  snaps in `packages/element/src/sizeHelpers.ts` replaced by the helper, a test case in
  `packages/element/tests/sizeHelpers.test.ts`, and a `packages/excalidraw/CHANGELOG.md` entry.
  The new math test passed (4 tests, vitest); the element test needs the repo's full install and
  was not run. The files had been read before recording started, so the clip shows the writes.
  The change was thrown away with the clone.
- **Recording:** [`infra/scripts/record-clip.mjs`](../../infra/scripts/record-clip.mjs): the
  installed Chrome, headless, own temp profile, Playwright `recordVideo` at 1280×720, until a
  `STOP` file appears. The writes landed 11.7 s to 34.0 s into the 71 s recording (file
  modification times minus the recorder's `t0.txt`).
- **Cut:** `sh infra/scripts/cut-clip.sh session.webm docs/assets 9.5 11.5 37.5 "real agent
  session on excalidraw"` ([script](../../infra/scripts/cut-clip.sh)): 2 s of the whole map at real speed, then 11.5–37.5 s
  zoomed on the right half of the map (where the five tiles and the "Changed" chips are) at
  2.8× with a caption saying so, 1.2 s of the whole map, and a 2.2 s end card. Frames were
  checked by eye: pulses visible, no local path, user name or other private text on screen.
- **Notes for D4 item 1:** no flicker or lag seen. The `vibe-atlas` process used 0.66 s of CPU
  over about 6 minutes (map, live watcher and the open tab's long poll) and 88 MB RSS, on a
  machine with a load average around 35.
- **Not in this clip:** the terminal half, the hook's tool labels, and blue "reading" pulses
  (live mode only sees writes; reads show only when an agent calls `highlight_files`). A
  split-screen take with the terminal is still the owner's to record if wanted, with the
  recipe above.
