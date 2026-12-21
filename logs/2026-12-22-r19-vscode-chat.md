# 2026-12-22 round 19: GitHub Copilot Chat in VS Code (branch `r19/atlas-vscode-chat`)

`recap` / `sessions` / `--agent vscode` (label "VS Code Copilot Chat"), the `session_recap` tool and the `--open` list
now read the chat sessions of VS Code's chat view (Copilot's agent mode among them). VS Code and every other agent
were not installed, run or signed in to; no real session or user data folder was read. Everything below is from public
source: github.com/microsoft/vscode, tag `1.151.1` (5333c1d), and github.com/microsoft/vscode-copilot-chat, tag
`v0.43.2026040705` (8b43cd3). Cursor, which is already its own source, is not read.

## Where the sessions are (`backend/src/vscode-chat-session.ts`)

- `chatSessionStore.ts`: one file per session, named by the session id, in
  `<user data>/User/workspaceStorage/<workspace id>/chatSessions/`, or `<user data>/User/globalStorage/emptyWindowChatSessions/`
  for a window with no folder (earlier: `workspaceStorage/no-workspace/chatSessions`). `<id>.json` before VS Code 1.109
  (the whole session, rewritten on save), `<id>.jsonl` from 1.109 (an append log). The store reads the log first and
  falls back to the flat file; so does the reader. No SQLite or compression is involved in the session files (the
  session index with titles is in `state.vscdb`; it is not read).
- `storageMain.ts` (`WorkspaceStorageMain`): `workspace.json` beside `state.vscdb` is `{ folder: <URI> }` or
  `{ workspace: <.code-workspace URI> }`. The folder of a session comes from it; a multi-root workspace file (JSONC) is
  read for its folders.
- `userDataPath.ts`: `<user data>` is `<product nameShort>` under `~/Library/Application Support`, `%APPDATA%` or
  `$XDG_CONFIG_HOME` / `~/.config`: `Code`, `Code - Insiders`, `Code - OSS`, and VSCodium's `VSCodium`, `VSCodium - Insiders`.
  `VSCODE_PORTABLE` gives `<portable>/user-data`; the Flatpak builds are added. `--user-data-dir` is not known:
  `VIBE_ATLAS_VSCODE_DIR` (one or more folders) names it, and the tests point it at a missing folder.

## The log and the session

- `objectMutationLog.ts`: one JSON entry per line: `{ kind: 0, v }` the whole session (first; compaction after 512 entries
  writes a new first one), `{ kind: 1, k, v }` set at a path, `{ kind: 3, k }` delete, `{ kind: 2, k, v?, i? }` push onto an
  array after cutting it to `i`. The reader replays it, skips an entry that does not apply and a torn last line.
- `chatModel.ts` (`ISerializableChatData`, version 3; 1 and 2 have the same requests): `requests[]` each with `timestamp`,
  `message` (`{ text, parts }` or a string), `response[]` (parts), `modelState { value, completedAt }`,
  `shouldBeRemovedOnSend { requestId, afterUndoStop? }`, `isSystemInitiated`; `customTitle` (v2: `computedTitle`),
  `workingDirectory` (agents window).
- Tool calls are `toolInvocationSerialized` (`chatService.ts`, `chatToolInvocation.ts` `toJSON`): `toolId`, messages with
  file links `[](file:///...#a-b)` (the words are localized; only the links are read), `isConfirmed` (Denied 0, Skipped 5
  mean it never ran; older: a boolean), `resultError`, `resultDetails`, `summary`, `toolSpecificData`, `startedAt`,
  `completedAt`, `subAgentInvocationId`. The tool's own input is not kept.
- Terminal (`runInTerminalTool.ts`, `chatService.ts` `IChatTerminalToolInvocationData`): `commandLine { original,
  toolEdited?, userEdited? }` (what ran is `userEdited ?? toolEdited ?? original`), `terminalCommandState { exitCode?,
  timestamp, duration }`, `terminalCommandOutput.text`, `isBackground`. A cancelled command is recorded with exit code -1.
- Edits are response parts after the edit tool's call: `textEditGroup { uri, edits: TextEdit[][] }` (a TextEdit is a range
  and the new text), `notebookEditGroup`, `externalEdit { editKind, uri, originalUri, diff }`, `workspaceEdit { edits:
  [{ oldResource, newResource }] }`. Tool ids from the extension's `package.json`: `copilot_readFile`,
  `copilot_replaceString`, `copilot_multiReplaceString`, `copilot_insertEdit`, `copilot_createFile`, `copilot_applyPatch`,
  `copilot_editNotebook`, `copilot_findTextInFiles`, `copilot_findFiles`, `copilot_searchCodebase`, `copilot_listDirectory`
  and `run_in_terminal` (`terminalToolIds.ts`).

## What the recap makes of it

Edits from the edit parts (a call that failed or was refused streamed none), lines added from the new text and removed
from the range the edit covered (an approximation: the replaced text is not kept); a file made by `create_file` is
new; a request that was taken back (`shouldBeRemovedOnSend`, from the undo stop it names when it names one) has its edits
marked as not happening, while its runs stay; reads and searches from the tool ids and the links in their messages (a
search that listed files names them); commands with VS Code's own exit code, output, time and duration, the command as
the person edited it, a refused one never ran, a background one has no outcome, a cancelled one (-1) and one with no exit
code are unknown with the reason. A sub-agent's steps are in the same response and count. A step's time is its tool's
`completedAt`, a command's timestamp plus duration, an edit's its tool's; steps with none follow the last time known; a
session with no step times (VS Code before the tool times were kept) is marked untimed and has no replay.

Wired like Zed: `--agent vscode`, `findSessions`, `nearestSessionFolder`, `newestSessionFolders`, `loadSession`,
`agentOfFile` (a file in a `chatSessions` folder), the session list, the MCP tool's enum, export labels, hints, the
`--session <file>` help. The `--agent` error and the "no session found" text name it. Wiring edits are small appends to
the existing lists (the Goose and Continue branches append to the same ones).

## Tests

`backend/tests/vscode-recap.test.ts` (36 tests): the story (a read, a listing search, an edit, a file made with a skipped
test, a failing then passing run, a failed edit, a refused rm, a force push with no exit code, a background server, a
cancelled and an unfinished run, an edited command, a rename, a delete, a create, a notebook edit, a sub-agent, a
multi-file edit, two requests taken back, a system request), the old flat v2 file, the log replay (equal to the flat
parse), URIs and drive letters, the user data folders per system, finding by folder across Code and Insiders with a
multi-root workspace, an empty-window session with a working directory, a session of a folder-less window not found, the
list, the CLI. Fixtures are written by `tests/support/vscode-story.mjs`; `tests/support/no-real-vscode.ts` (bun preload)
points `VIBE_ATLAS_VSCODE_DIR` at a missing folder. recap-check section 29.

## Numbers

`bun run build && bun run test && bun run typecheck`: 1256 pass, 2 skip, 1 fail on the first full run (a git commit in
`session-recap.test.ts` hit the 5 s test timeout under machine load over 100; the file passes alone, 70/70), the
typecheck passes; baseline 1221 pass, 1 skip. `recap-check.mjs` 131/132: the new section 29 (6 checks) passes; the one
failure, "live mode is on, as in open", is a timing check that failed under the same load and is not touched by this
change (126 before).

After rebasing onto main with Continue (f474ee2): typecheck passes; `vscode-recap`, `cli`, `cline-recap`,
`copilot-recap`, `gemini-recap`, `session-recap`, `session-list` tests 198 pass, 0 fail; `recap-check.mjs` 138/138
(Continue's section 27 and this one, 29).

## Limits

No real session was ever seen; the shapes are the source's at one tag, and VS Code changes this store often (the log is
new in 1.109). A window with no folder is found only when the session names a `workingDirectory`. Remote windows (SSH,
WSL, dev containers) name their folder with a `vscode-remote:` URI and are not found from a local folder. Whether the
person kept or undid an edit in the editor afterwards is not in the record (only a restored checkpoint is). Removed-line
counts are the covered lines, not a diff. The session index (`state.vscdb`) is not read, so a session without a
`customTitle` has no title (the list shows the edits instead). Other VS Code forks (Windsurf, Trae, Kiro) are not read.
