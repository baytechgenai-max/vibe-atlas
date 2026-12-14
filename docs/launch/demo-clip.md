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
  `TODO(owner, D4)` line under it. Keep the web demo link: it is the "try it" path.

## While recording, note for D4 item 1

Which agent and version, which repository and commit, whether anything flickered or lagged, and
the CPU load of `vibe-atlas` during the run (Activity Monitor). Put it in `logs/` with the date.
