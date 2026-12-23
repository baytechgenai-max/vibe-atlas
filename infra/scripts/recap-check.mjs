#!/usr/bin/env node
/**
 * End-to-end check of `vibe-atlas recap` against the built CLI.
 *
 * Builds a scratch git repository and a Claude Code transcript for it in a scratch
 * `CLAUDE_CONFIG_DIR` (a main session and one sub-agent: reads, a search, edits, a new file, an edit
 * to package.json and to CLAUDE.md, an edit outside the folder, a failed edit, a force push), then:
 *   1. `recap <repo>` prints the blast radius;
 *   2. `recap --json` matches it;
 *   3. `recap --session <prefix>` picks the older session; an unknown one fails with exit 1;
 *   4. `recap --open` serves the map with the edits marked (read over the companion's HTTP API),
 *      and the printed link focuses the folder the edits share;
 *   5. with a CDP port, loads that link in headless Chrome: no console error, and saves a screenshot;
 *   6. files changed by shell commands: a second repository and a session that ran just now (an
 *      Edit, `npm install`, a generator): the recap lists what git saw change that no edit tool
 *      touched, in text, `--json` and as marks on the `--open` map;
 *   7. a Codex rollout in a scratch `CODEX_HOME` (apply_patch inside an exec script, a refused
 *      patch, a command): `recap --agent codex` and the default pick the newest of both agents;
 *   8. `sessions` lists the first repository's two sessions (counts, flags, a title that is not
 *      the prompt; `--prompts` adds it), `recap <dir> 2` picks the older one;
 *   9. `recap --export` writes one HTML file: the recap and replay, no prompt, command line or
 *      absolute path, a CSP by hash;
 *  10. `sessions --open` serves the map with the session list (`/api/sessions`), and picking the
 *      older one (`/api/session`) moves the marks and the replay to it;
 *  11. with a CDP port (Chrome wanted), also in headless Chrome through playwright-core (its own
 *      browser and profile): the list in the page, picking a session lights its file, and the
 *      exported file opened from disk plays with no console error and no request;
 *  12. files changed by commands in a repository with non-ASCII names and a deletion made two hours
 *      before the session (QA 2026-12-19, bugs A and B): nothing listed, the earlier edit counted,
 *      the deletion uncertain; and a Codex heredoc writing a document holding an example patch is
 *      a command, not an edit (bug C).
 *  13. the review checklist (2026-12-20): a session that skipped a test, failed a test run, then
 *      piped one and edited after it; recap in a subfolder finds the session above; an
 *      api-request-blob copy is counted once; --markdown and --export review.md.
 *  14. a failed test run stays a failed run (QA 2026-12-20): the fixtures in backend/tests/fixtures,
 *      a Claude Code Bash result marked as an error with no "Exit code" line (and refused calls),
 *      and a Codex test run that ends in a write_stdin poll.
 *  15. a Cursor agent transcript in a scratch `VIBE_ATLAS_CURSOR_DIR` (the synthetic fixture): recap,
 *      sessions and --agent cursor; the test outcome is unknown, with the reason.
 *  17. a Gemini CLI session file in a scratch `VIBE_ATLAS_GEMINI_DIR` (the synthetic fixture, Gemini
 *      CLI's current layout: a short project name with `.project_root`): recap, sessions and
 *      --agent gemini; the test runs' outcomes come from the exit codes Gemini CLI kept.
 *  18. OpenCode sessions in a scratch `VIBE_ATLAS_OPENCODE_DIR` (the synthetic fixtures): 1.0-1.1's
 *      JSON files under storage/, read with no SQLite; and, when the `sqlite3` command is there, 2.x's
 *      tables in opencode.db, read through it (plain Node 20 has no SQLite of its own): recap,
 *      sessions and --agent opencode, the test runs' outcomes from the exit codes OpenCode kept.
 *  19. an opencode.db OpenCode has closed (WAL mode, no -wal or -shm beside it): read by this Node's
 *      own reader (`node:sqlite` on 22.13+, else the `sqlite3` command) and, on macOS, by Apple's
 *      `/usr/bin/sqlite3`, which refuses a plain read-only open of it; nothing is added beside the
 *      file and the file is byte for byte the same.
 *  20. a GitHub Copilot CLI session in a scratch `VIBE_ATLAS_COPILOT_DIR` (the synthetic fixture,
 *      `session-state/<id>/events.jsonl` with its `workspace.yaml`): recap, sessions and --agent
 *      copilot; the test runs' outcomes from the exit codes Copilot CLI kept, a sub-agent, a type
 *      check read back later, a build that never finished; and the log given by path to --session.
 *  21. a Cline task in a scratch `VIBE_ATLAS_CLINE_DIR` (the hand-written fixture, `tasks/<taskId>/
 *      api_conversation_history.json` with `ui_messages.json`): recap, sessions and --agent cline; the
 *      test runs' outcomes from the exit codes Cline wrote, a command with no exit code recorded, one
 *      still running, a build with no result; and the task's folder given by path to --session.
 *  22. Cline 4.x sessions in the same scratch folder (the hand-written fixtures, `db/sessions.db` and
 *      `sessions/<id>/`, the SDK's messages): recap, sessions and --agent cline; the test runs' outcomes
 *      from the `Command exited with code N` the tools return, a plan-mode refusal, a timeout, a
 *      sub-agent's file; a task carried over from 3.x listed once; and, with no `sqlite3` command here,
 *      the sessions listed from their manifest files.
 *  23. a Roo Code task in a scratch `VIBE_ATLAS_ROO_DIR` (the hand-written fixture, `tasks/<taskId>/
 *      api_conversation_history.json`, native tool_use blocks with a `ts` each): recap, sessions and
 *      --agent roo; the test runs' outcomes from the exit codes Roo wrote, a command with no exit code
 *      recorded, a denied and a failed edit, a build with no result; and the task's folder given by
 *      path to --session.
 *  24. Kilo Code in a scratch `VIBE_ATLAS_KILO_DIR`: the earlier extension's task (Roo's layout) and,
 *      when the `sqlite3` command is there, Kilo 7's `kilo.db` (OpenCode 1.x's tables): sessions,
 *      --agent kilo, recap by id, the sub-agent's file counted.
 *
 *  25. Aider in a scratch repository (the hand-written history in `.aider.chat.history.md`, in Aider's
 *      format from its v0.86.2 source, with the commits it names made for real in the repository):
 *      recap, sessions and --agent aider; each `# aider chat started at` header a session, one
 *      started and closed again not listed; the line counts and times from `git show --numstat` for
 *      the commits Aider names; /test outcomes from Aider's own words (it records no exit code); a
 *      history named by AIDER_CHAT_HISTORY_FILE; the file given by path to --session.
 *
 *  26. Zed in a scratch `VIBE_ATLAS_ZED_DIR` (`threads/threads.db` as Zed's db.rs declares it, the hand-written
 *      threads in Zed's own JSON, zstd-compressed where this Node can: Node 22.15+): sessions, recap and
 *      --agent zed; the thread found by the folder it was opened in, a sub-agent thread read with its
 *      parent, a legacy thread stored as JSON; the edits' lines from the diff Zed keeps; the test runs'
 *      exit codes from the result's words; a command with no exit code unknown; no replay (Zed keeps no
 *      time for each step); the database given by path to --session.
 *
 *  27. Continue in a scratch `VIBE_ATLAS_CONTINUE_DIR` (`sessions/<id>.json` and the `sessions.json` index as
 *      Continue's core/util/history.ts writes them, hand-written from its types): an agent-mode chat of the
 *      extension (workspace as a file URI) and a `cn` session (workspace as a path), sessions, recap and
 *      --agent continue; the edits from the tool calls (edit_existing_file with no line counts, cn's diffs),
 *      the test runs' outcomes from the status Continue records, a force push and a skipped test flagged,
 *      no replay (the file keeps no time for each step); a session file given by path to --session.
 *  28. Goose in a scratch `VIBE_ATLAS_GOOSE_DIR` (`sessions/sessions.db` as Goose's session_manager.rs declares
 *      it, the hand-written messages in Goose's own JSON): sessions, recap and --agent goose; the session found
 *      by its working folder, a sub-agent's session read with its parent, an older session whose shell records
 *      no exit code, a legacy `.jsonl` file the database did not import; the test runs' exit codes from the
 *      shell's structured output; a declined command that never ran; the database given by path to --session.
 *  29. GitHub Copilot Chat in VS Code in a scratch `VIBE_ATLAS_VSCODE_DIR` (`User/workspaceStorage/<id>/chatSessions`
 *      with its workspace.json, the hand-written session as the append log of VS Code 1.109+ and as the flat
 *      file of earlier ones): sessions, recap and --agent vscode; the folder from workspace.json; edits from
 *      the text edit parts, test runs with VS Code's own exit codes, a command with no exit code unknown,
 *      a request taken back marked as not happening, the steps' times; the file given by path to --session.
 *  30. Qwen Code in a scratch `VIBE_ATLAS_QWEN_DIR` (`projects/<project>/chats/<id>.jsonl` as Qwen Code's
 *      ChatRecordingService writes it at tag v0.30.9, hand-written; a sub-agent's transcript under `subagents/`; a
 *      session from before v0.4.0 in Gemini CLI's older format): sessions, recap and --agent qwen; the edits' lines
 *      from the diff Qwen Code keeps (one in its deflate display envelope); the test runs' exit codes from the shell
 *      result; a skipped test, a force push and the CI file flagged; the older format through the Gemini CLI parser;
 *      the session file given by path to --session; --export labels it.
 *  31. Kimi CLI in a scratch `VIBE_ATLAS_KIMI_DIR` (`sessions/<MD5 of the folder>/<id>/wire.jsonl` as Kimi CLI writes it
 *      at tag 1.52.0, hand-written; `kimi.json` naming the folder; a foreground sub-agent's messages in the parent's
 *      log and a background one's in `subagents/<id>/wire.jsonl`; a session from 0.59 with no metadata line):
 *      sessions, recap and --agent kimi; the edits' lines from Kimi CLI's diff blocks; the test runs' exit codes
 *      from Shell's result messages; a skipped test, a force push and the CI file flagged; the older log by id
 *      prefix; the wire log given by path to --session; --export labels it.
 *  32. Crush in a scratch project (`<project>/.crush/crush.db` as Crush v1.1.0 writes it, hand-written; scratch
 *      `VIBE_ATLAS_CRUSH_DATA` / `VIBE_ATLAS_CRUSH_CONFIG` for its global folders): sessions, recap and --agent crush;
 *      the sub-agent's session read with its parent; the test runs fail then pass from Crush's verdict lines; a force
 *      push and the CI file flagged; the older session by id prefix; crush.db given by path to --session; --export
 *      labels it.
 *  33. OpenHands in a scratch `VIBE_ATLAS_OPENHANDS_DIR` (`<id hex>/events/event-00000-<id>.json` with
 *      `base_state.json` and `meta.json`, as OpenHands v1.58.0's agent-server 1.73.1 persists them, hand-written):
 *      sessions, recap and --agent openhands; the edits' lines from the whole file before and after; the test runs
 *      fail then pass from the terminal result; a skipped test, a force push and the CI file flagged; the older
 *      conversation by id prefix; a conversation given by path to --session; --export labels it.
 *  35. Codewhale in a scratch `VIBE_ATLAS_CODEWHALE_DIR` (`sessions/<id>.json` SavedSession with a journal, as
 *      Codewhale v0.10.5 writes it, hand-written; approval receipts for an older session without a journal; a
 *      sub-agent transcript artifact under the workspace): sessions, recap and --agent codewhale; the edits' lines
 *      from the diff in each result; the sub-agent's file read with its parent; the test runs fail then pass from
 *      the bash result; a force push and the CI file flagged; the older session by id prefix; the saved session
 *      given by path to --session; --export labels it.
 *  36. oh-my-pi (`omp`) in a scratch `VIBE_ATLAS_OMP_DIR` (`sessions/<folder>/<time>_<id>.jsonl` as oh-my-pi v19.8.8
 *      writes it: a fixed-width 256-byte title slot, a v3 header, JSONL message entries, its own sub-agent transcript
 *      beside the parent's; hand-written): sessions, recap and --agent omp; edits' lines from its line-numbered diff
 *      and from oldText/newText; the test runs fail then pass from details.exitCode and the notice; a skipped test, a
 *      force push and the CI file flagged; the older session by id prefix; the session file given by path to
 *      --session; --export labels it.
 *  37. Forge in a scratch `VIBE_ATLAS_FORGE_DIR` (`.forge.db` as Forge v2.14.0 writes it, hand-written): sessions,
 *      recap and --agent forge; the sub-agent's conversation read with its parent; the test runs fail then pass from
 *      Forge's shell exit_code; a force push and the CI file flagged; the older conversation by id prefix (the earlier
 *      on-disk shapes); .forge.db given by path to --session; --export labels it.
 *  38. pi in a scratch `VIBE_ATLAS_PI_DIR` (`sessions/--<folder>--/<ts>_<id>.jsonl` as pi writes it at tag v1.11.0,
 *      hand-written; a `/tree` side branch and a `/fork` copy in `parentSession`; a version 1 session): sessions, recap
 *      and --agent pi; edit lines from pi's unified patch, the test runs' exit codes from pi's status line, a timeout
 *      and an abort unknown; a skip added, a force push and the CI file flagged; the fork counts only its own turn; the
 *      older session by id prefix; the session file given by path to --session; --export labels it.
 *  39. FreeHand in a scratch `VIBE_ATLAS_FREEHAND_DIR` (`sessions/<id>/` with session.json, transcript.json and
 *      log/journal.jsonl as microsoft/FreeHand at commit e8dfbed writes them, hand-written; a transcript-only
 *      Anthropic-format session): sessions, recap and --agent freehand; bash runs with exit codes from the journal
 *      (or the result's exit tail) and test summaries from the output files; a timeout, a tool error and a missing
 *      result unknown; the older session by id prefix; transcript.json given by path to --session; --export labels it.
 *  40. Open Interpreter in a scratch `INTERPRETER_HOME` (`sessions/YYYY/MM/DD/rollout-*.jsonl` in Codex's
 *      format, hand-written; titles from `session_index.jsonl`): sessions, recap and --agent open-interpreter;
 *      the test runs fail then pass; the sub-agent's edits count; a force push, the CI file and a failed patch
 *      flagged; the older session by id prefix; the rollout given by path to --session; --export labels it.
 *  41. Deep Code CLI in a scratch `VIBE_ATLAS_DEEPCODE_DIR` (`projects/<project-code>/<session-id>.jsonl` with
 *      `sessions-index.json`, as lessweb/deepcode-cli v0.7.2 writes them, hand-written): sessions, recap and
 *      --agent deepcode; the edits' lines from diff_details and, for an edit naming only its snippet_id, the file the
 *      read registered; the test runs fail then pass from bash's result; a skip added, a force push and the CI file
 *      flagged; a refused, timed-out, background and result-less command; the older session by id prefix; the JSONL
 *      given by path to --session; --export labels it.
 *  42. Mistral Vibe in a scratch `VIBE_ATLAS_VIBE_DIR` (`session_<stamp>_<id>/meta.json` + `messages.jsonl` as Mistral
 *      Vibe v3.2.7 writes them, hand-written; an older session with no `tool_result` objects): sessions, recap and
 *      --agent vibe; the edits' lines from the arguments; the test runs' exit codes from bash's results; a skipped
 *      test, a force push and the CI file flagged; the older log by id prefix; messages.jsonl given by path to
 *      --session; --export labels it.
 *  43. Amazon Q CLI in a scratch `VIBE_ATLAS_AMAZONQ_DIR` (`data.sqlite3` as Amazon Q v1.19.7 writes it, hand-written:
 *      `conversations (key, value)`, key the folder, value the ConversationState JSON): sessions, recap and
 *      --agent amazon-q; the test runs fail then pass from the command results' JSON exit_status; a force push flagged
 *      and the refused rm not run; the older conversation in another folder by id prefix; data.sqlite3 given by
 *      path to --session; --export labels it.
 *
 *  44. Codebuff in a scratch `VIBE_ATLAS_CODEBUFF_DIR` (`projects/<folder>/chats/<id>/chat-messages.json` and
 *      `run-state.json` as the CLI's HEAD 9d361ed saves them, hand-written): sessions, recap and --agent codebuff; the
 *      edits' lines from str_replace's replacements, write_file's content and apply_patch's diff; the test runs fail
 *      then pass from run-state.json's exit codes; a force push, a skipped test and a failed edit flagged; a sub-agent's
 *      edit from the chat's output string; the older chat by id prefix; a chat folder given by path to --session; --export.
 *  45. MiMo Code in a scratch `VIBE_ATLAS_MIMOCODE_DIR` (`mimocode.db` with the 1.x `session` / `message` / `part`
 *      tables as MiMo Code v0.1.18 writes them, hand-written; snake_case tool arguments, a multiedit, a notebook_edit
 *      and a sub-agent session): sessions, recap and --agent mimocode; the test runs fail then pass from the exit codes
 *      MiMo Code keeps; a skip added by multiedit, a force push and the CI file flagged, a build still running
 *      unknown; the older session by id prefix; --export labels it.
 *  46. jcode in a scratch `VIBE_ATLAS_JCODE_DIR` (`sessions/<id>.json` snapshot plus `sessions/<id>.journal.jsonl`
 *      append-only entries, as jcode v1.11.7 writes them, hand-written; a stale journal prefix skipped, a duplicate
 *      message dropped): sessions, recap and --agent jcode; the test runs fail then pass from bash's `Exit code` and
 *      the runner's summary; a skip added, a force push and the CI file (apply_patch) flagged; the gate refusal not
 *      run, background and timeout-promoted runs unknown, a call with no result unknown; the older session by id
 *      prefix; the snapshot given by path to --session; --export labels it.
 *  47. Janus in a scratch `VIBE_ATLAS_JANUS_DIR` (`sessions/--<folder>--/<ts>_<id>.jsonl` as Janus v0.3.2 writes them:
 *      the pi engine 1.6.1, the same pi fixture files, hand-written; a `/tree` side branch, a `/fork` copy in
 *      `parentSession`, a version 1 session): sessions, recap and --agent janus; edit lines from the engine's unified
 *      patch, test runs fail then pass from its status line; a skip added, a force push and the CI file flagged; the
 *      fork counts only its own turn; the older session by id prefix; the session file given by path to --session;
 *      --export labels it as a Janus session.
 *  48. DeepSeek Reasonix in a scratch `VIBE_ATLAS_REASONIX_DIR` (`projects/<slug>/sessions/<UTC timestamp>-<model>.jsonl`
 *      as studio-v2.61.0 writes them: a `provider.Message` per line; the native event log `replace`/`append` preferred
 *      over the checkpoint, hand-written): sessions, recap and --agent reasonix; edit/write/multi_edit line counts from
 *      the arguments, a failed edit changed nothing, test runs fail then pass from `tool_execution.exitCode`/`state`, a
 *      skip added, a force push and the CI file flagged; the older session by id prefix; the session file given by path
 *      to --session; --export labels it as a Reasonix session.
 *  49. Qoder CLI in a scratch `VIBE_ATLAS_QODER_DIR` (`projects/<slug>/<session-id>.jsonl`, Claude Code's JSONL as
 *      @qoder-ai/qodercli 1.2.3 writes it, hand-written): sessions, recap and --agent qoder; edit/write line counts from
 *      `toolUseResult.structuredPatch` (a new file marked new), a failed edit changed nothing, test runs fail then pass
 *      from Bash and PowerShell results, a skip added, a force push and the CI file flagged; a metadata-first
 *      (resumed/forked) transcript whose PowerShell failure has long output and parallel tool results; the older
 *      session by id prefix; the session file given by path to --session; --export labels it as a Qoder CLI session.
 *  50. Factory Droid CLI in a scratch `VIBE_ATLAS_DROID_DIR` (`sessions/<project-dir>/<uuid>.jsonl` and the older
 *      flat `sessions/<uuid>.jsonl`, as `@factory/cli` 1.40.0 writes them: a `session_start` summary line, then
 *      `message` records with Anthropic-shaped blocks, hand-written): sessions, recap and --agent droid; tool results
 *      in the daemon's role `tool` messages (and a user message in the older flat session); edit/write line counts
 *      from `old_str`/`new_str` and `content`, ApplyPatch (file_path + input) parsed, a failed edit changed nothing,
 *      test runs fail then pass from Execute results (`Exit code N`), a `fireAndForget` run unknown, Glob `folder` and
 *      LS `directory_path` roots, a skip added, a force push and the CI file flagged, an `llm_only` / `user_only` /
 *      hook message not the prompt; a `fireAndForget` run that finished during launch (serialized output + exitCode)
 *      and a failed edit in a tool message; the older session by id prefix; the session file given by path to
 *      --session; --export labels it as a Factory Droid CLI session.
 *  51. Qoder CLI CN in a scratch `VIBE_ATLAS_QODERCN_DIR` (`projects/<slug>/<session-id>.jsonl`, the same Claude Code's
 *      JSONL as @qodercn-ai/qoderclicn 1.2.3 writes it under ~/.qoder-cn, hand-written): sessions, recap and
 *      --agent qodercn; edit/write line counts from `toolUseResult.structuredPatch`, a failed edit changed nothing,
 *      test runs fail then pass from Bash and PowerShell results, a skip added, a force push and the CI file flagged;
 *      a metadata-first (resumed/forked) transcript whose PowerShell failure has long output and parallel tool
 *      results; the older session by id prefix; the session file given by path to --session; --export labels it as
 *      a Qoder CLI CN session.
 *  52. Devin CLI in a scratch `VIBE_ATLAS_DEVIN_DIR` (`cli/sessions/<id>/meta.json` + `log.jsonl` for the file store,
 *      `cli/sessions.db` for the default SQLite store, as `devin` 3000.18.2 writes them, hand-written): sessions,
 *      recap and --agent devin from both stores; tool calls, edit/write/apply_patch/notebook_edit line counts, a
 *      failed edit changed nothing, test runs fail then pass and a build fails from exec results, a background run
 *      and a call with no result unknown, a subagent's chain and a compaction copy not counted twice; the older
 *      session by id prefix; the log and the database given by path to --session; --export labels it as a Devin CLI
 *      session.
 *
 *   node infra/scripts/recap-check.mjs [cdpPort] [screenshot.png]
 *
 * Run `bun run build` (or `npm run build:node`) first.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { migratedStory, sdkStory, writeSdkStore, writeSession } from "../../backend/tests/support/cline-fixture.mjs";
import { fileUri, oldStory, toLog, vscodeStory, writeChatFile } from "../../backend/tests/support/vscode-story.mjs";
import { hasZstd, writeThreads, zedStory } from "../../backend/tests/support/zed-fixture.mjs";
import { cliStory, ideStory, writeContinue } from "../../backend/tests/support/continue-fixture.mjs";
import { currentStory as gooseStory, oldStory as gooseOldStory, subagentStory as gooseSubStory, T0 as GOOSE_T0, writeLegacy, writeSessions } from "../../backend/tests/support/goose-fixture.mjs";
import { FORK_ID as PI_FORK, MAIN_ID as PI_MAIN, OLD_ID as PI_OLD, forkTail as piForkTail, mainStory as piStory, oldStory as piOldStory, writePiSession } from "../../backend/tests/support/pi-fixture.mjs";
import { MAIN_ID as AMAZONQ_MAIN, OLD_ID as AMAZONQ_OLD, oldStory as amazonQOldStory, T0 as AMAZONQ_T0, conversationState as amazonQState, mainStory as amazonQStory, writeAmazonQDb } from "../../backend/tests/support/amazon-q-fixture.mjs";
import { AGENT_CALL as CRUSH_AGENT, mainStory as crushStory, MAIN_ID as CRUSH_MAIN, OLD_ID as CRUSH_OLD, oldStory as crushOldStory, subagentStory as crushSubStory, T0 as CRUSH_T0, writeCrushDb } from "../../backend/tests/support/crush-fixture.mjs";
import { MAIN_ID as DEEPCODE_MAIN, mainStory as deepcodeStory, OLD_ID as DEEPCODE_OLD, oldStory as deepcodeOldStory, projectCode as deepcodeProjectCode, writeDeepCodeSession } from "../../backend/tests/support/deepcode-fixture.mjs";
import { MAIN_ID as CODEBUFF_MAIN, mainStory as codebuffStory, OLD_ID as CODEBUFF_OLD, oldStory as codebuffOldStory, writeCodebuffChat } from "../../backend/tests/support/codebuff-fixture.mjs";
import { MAIN_ID as OPENHANDS_MAIN, mainStory as openhandsStory, OLD_ID as OPENHANDS_OLD, oldStory as openhandsOldStory, writeOpenHandsConversation } from "../../backend/tests/support/openhands-fixture.mjs";
import { mainStory as oiStory, MAIN_ID as OI_MAIN, OLD_ID as OI_OLD, oldStory as oiOldStory, SUB_ID as OI_SUB, subStory as oiSubStory, writeIndex as writeOiIndex, writeSession as writeOiSession } from "../../backend/tests/support/open-interpreter-fixture.mjs";
import { MAIN_ID as MIMOCODE_MAIN, mainStory as mimocodeStory, OLD_ID as MIMOCODE_OLD, oldStory as mimocodeOldStory, writeMiMoDb } from "../../backend/tests/support/mimocode-fixture.mjs";
import { MAIN_ID as JCODE_MAIN, mainStory as jcodeStory, OLD_ID as JCODE_OLD, oldStory as jcodeOldStory, otherStory as jcodeOtherStory, writeJcodeSession } from "../../backend/tests/support/jcode-fixture.mjs";
import { HIDDEN_ID as DEVIN_HIDDEN, MAIN_ID as DEVIN_MAIN, OLDER_ID as DEVIN_OLDER, mainStory as devinStory, olderStory as devinOldStory, hiddenStory as devinHiddenStory, writeDevinDb, writeFileStore as writeDevinFileStore } from "../../backend/tests/support/devin-fixture.mjs";
import { AGENT_ID as CODEWHALE_AGENT, hiddenSessions as codewhaleHidden, mainStory as codewhaleStory, MAIN_ID as CODEWHALE_MAIN, OLD_ID as CODEWHALE_OLD, oldReceipts as codewhaleReceipts, oldStory as codewhaleOldStory, subagentTranscript as codewhaleSubagent, writeCodewhaleSession } from "../../backend/tests/support/codewhale-fixture.mjs";
import { MAIN_ID as OMP_MAIN, mainStory as ompStory, OLD_ID as OMP_OLD, oldStory as ompOldStory, SUB_ID as OMP_SUB, subStory as ompSubStory, writeOmpSession } from "../../backend/tests/support/omp-fixture.mjs";
import { AGENT_ID as FORGE_AGENT, mainStory as forgeStory, MAIN_ID as FORGE_MAIN, OLD_ID as FORGE_OLD, oldStory as forgeOldStory, subagentStory as forgeSubStory, T0 as FORGE_T0, writeForgeDb } from "../../backend/tests/support/forge-fixture.mjs";
import { MAIN_ID as FREEHAND_MAIN, mainStory as freehandStory, OLD_ID as FREEHAND_OLD, oldStory as freehandOldStory, writeFreeHandSession } from "../../backend/tests/support/freehand-fixture.mjs";
import { MAIN_ID as VIBE_MAIN, mainStory as vibeStory, OLD_ID as VIBE_OLD, oldStory as vibeOldStory, writeVibeSession } from "../../backend/tests/support/vibe-fixture.mjs";
import { backgroundStory as kimiBgStory, BG_AGENT as KIMI_BG, FG_AGENT as KIMI_FG, foregroundStory as kimiFgStory, MAIN_ID as KIMI_MAIN, mainStory as kimiStory, OLD_ID as KIMI_OLD, oldStory as kimiOldStory, writeKimiSession } from "../../backend/tests/support/kimi-fixture.mjs";
import { legacyStory as qwenLegacyStory, mainStory as qwenStory, MAIN_ID as QWEN_MAIN, subagentStory as qwenSubStory, writeQwenLegacy, writeQwenSession } from "../../backend/tests/support/qwen-fixture.mjs";
import { besideFile, hasSqlite3, story, v1Sql, v2Sql, writeClosedDb, writeDb, writeStorage } from "../../backend/tests/support/opencode-fixture.mjs";

if (typeof WebSocket === "undefined" && !process.execArgv.includes("--experimental-websocket")) {
  const result = spawnSync(process.execPath, ["--experimental-websocket", fileURLToPath(import.meta.url), ...process.argv.slice(2)], { stdio: "inherit" });
  process.exit(result.status ?? 1);
}

const here = path.dirname(fileURLToPath(import.meta.url));
const entry = path.join(here, "..", "..", "backend", "dist", "index.js");
const [cdpPort, shot = path.join(os.tmpdir(), "vibe-atlas-recap.png")] = process.argv.slice(2);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let checks = 0;
let failures = 0;
function check(label, ok, detail) {
  checks += 1;
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail === undefined ? "" : ` — ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`);
}

// --- scratch repository and transcript ---------------------------------------------------------
const scratch = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-recap-")));
const repo = path.join(scratch, "my project");
const config = path.join(scratch, "claude");
const write = (rel, text) => {
  fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
  fs.writeFileSync(path.join(repo, rel), text);
};
const git = (...args) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: repo, stdio: "ignore" });
fs.mkdirSync(repo);
git("init", "-q", "-b", "main");
for (const name of ["a", "b", "c", "d"]) write(`src/api/${name}.ts`, `export const ${name} = 1;\n`.repeat(30));
for (const name of ["x", "y"]) write(`src/ui/${name}.ts`, `export const ${name} = 2;\n`.repeat(30));
write("docs/guide.md", "# guide\n".repeat(40));
write("package.json", '{ "name": "p" }\n');
write("CLAUDE.md", "Be careful.\n");
git("add", "-A");
git("commit", "-q", "-m", "init");
// What the "agent" left on disk: two uncommitted edits and a new file.
fs.appendFileSync(path.join(repo, "src/api/a.ts"), "export const more = 1;\n");
fs.appendFileSync(path.join(repo, "package.json"), "\n");
write("src/api/new.ts", "export const n = 1;\nexport const m = 2;\n");

const folder = path.join(config, "projects", repo.replace(/[^A-Za-z0-9]/g, "-"));
fs.mkdirSync(path.join(folder, "1111aaaa-main", "subagents"), { recursive: true });
let n = 0;
function call(name, input, at, result, sessionId = "1111aaaa-main") {
  const id = `toolu_${++n}`;
  const base = { cwd: repo, sessionId, timestamp: at };
  const lines = [JSON.stringify({ ...base, type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] } })];
  if (result) {
    lines.push(
      JSON.stringify({
        ...base,
        type: "user",
        message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "ok", ...(result.error ? { is_error: true } : {}) }] },
        toolUseResult: result.toolUseResult,
      }),
    );
  }
  return lines;
}
const patch = (plus, minus) => ({ structuredPatch: [{ lines: [...Array(plus).fill("+a"), ...Array(minus).fill("-b")] }] });
const main = [
  JSON.stringify({ type: "user", cwd: repo, sessionId: "1111aaaa-main", timestamp: "2026-12-17T08:00:00.000Z", message: { role: "user", content: "add a thing" } }),
  ...call("Read", { file_path: path.join(repo, "docs/guide.md") }, "2026-12-17T08:01:00.000Z", { toolUseResult: { type: "text" } }),
  ...call("Grep", { pattern: "export", path: "src/ui" }, "2026-12-17T08:02:00.000Z", { toolUseResult: { filenames: ["src/ui/x.ts", "src/ui/y.ts"] } }),
  ...call("Edit", { file_path: path.join(repo, "src/api/a.ts") }, "2026-12-17T08:03:00.000Z", { toolUseResult: patch(1, 0) }),
  ...call("Write", { file_path: path.join(repo, "src/api/new.ts"), content: "x" }, "2026-12-17T08:04:00.000Z", { toolUseResult: { type: "create", ...patch(2, 0) } }),
  ...call("Edit", { file_path: path.join(repo, "package.json") }, "2026-12-17T08:05:00.000Z", { toolUseResult: patch(1, 0) }),
  ...call("Edit", { file_path: path.join(repo, "CLAUDE.md") }, "2026-12-17T08:06:00.000Z", { toolUseResult: patch(1, 1) }),
  ...call("Edit", { file_path: path.join(scratch, "elsewhere", "notes.txt") }, "2026-12-17T08:07:00.000Z", { toolUseResult: patch(3, 0) }),
  ...call("Edit", { file_path: path.join(repo, "src/api/b.ts") }, "2026-12-17T08:08:00.000Z", { error: true }),
  ...call("Bash", { command: "git push --force origin main" }, "2026-12-17T08:09:00.000Z", { toolUseResult: { stdout: "" } }),
];
fs.writeFileSync(path.join(folder, "1111aaaa-main.jsonl"), main.join("\n") + "\n");
fs.writeFileSync(
  path.join(folder, "1111aaaa-main", "subagents", "agent-1.jsonl"),
  call("Edit", { file_path: path.join(repo, "src/api/c.ts") }, "2026-12-17T08:10:00.000Z", { toolUseResult: patch(2, 2) }).join("\n") + "\n",
);
// An older session, picked only by --session.
fs.writeFileSync(path.join(folder, "0000bbbb-old.jsonl"), call("Edit", { file_path: path.join(repo, "docs/guide.md") }, "2026-12-16T08:00:00.000Z", { toolUseResult: patch(1, 0) }, "0000bbbb-old").join("\n") + "\n");
fs.utimesSync(path.join(folder, "0000bbbb-old.jsonl"), new Date(2026, 0, 1), new Date(2026, 0, 1));

const amazonqData = path.join(scratch, "amazonq-data");
const env = { ...process.env, VIBE_ATLAS_CODEBUFF_DIR: path.join(scratch, "codebuff"), VIBE_ATLAS_AMAZONQ_DIR: amazonqData, CLAUDE_CONFIG_DIR: config, CODEX_HOME: path.join(scratch, "codex"), VIBE_ATLAS_CURSOR_DIR: path.join(scratch, "cursor"), VIBE_ATLAS_GEMINI_DIR: path.join(scratch, "gemini"), VIBE_ATLAS_OPENCODE_DIR: path.join(scratch, "opencode"), VIBE_ATLAS_MIMOCODE_DIR: path.join(scratch, "mimocode"), VIBE_ATLAS_JCODE_DIR: path.join(scratch, "jcode"), JCODE_HOME: "", MIMOCODE_DB: "", MIMOCODE_HOME: "", VIBE_ATLAS_COPILOT_DIR: path.join(scratch, "copilot"), VIBE_ATLAS_CLINE_DIR: path.join(scratch, "cline"), VIBE_ATLAS_ROO_DIR: path.join(scratch, "roo"), VIBE_ATLAS_KILO_DIR: path.join(scratch, "kilo"), VIBE_ATLAS_ZED_DIR: path.join(scratch, "zed"), VIBE_ATLAS_GOOSE_DIR: path.join(scratch, "goose"), VIBE_ATLAS_QWEN_DIR: path.join(scratch, "qwen"), VIBE_ATLAS_KIMI_DIR: path.join(scratch, "kimi"), VIBE_ATLAS_DEEPCODE_DIR: path.join(scratch, "deepcode"), VIBE_ATLAS_VIBE_DIR: path.join(scratch, "vibe"), INTERPRETER_HOME: path.join(scratch, "open-interpreter"), VIBE_ATLAS_CRUSH_DATA: path.join(scratch, "crush-data"), VIBE_ATLAS_CRUSH_CONFIG: path.join(scratch, "crush-config"), CRUSH_DATA_DIR: "", VIBE_ATLAS_OPENHANDS_DIR: path.join(scratch, "openhands"), VIBE_ATLAS_CODEWHALE_DIR: path.join(scratch, "codewhale"), VIBE_ATLAS_FREEHAND_DIR: path.join(scratch, "freehand"), FREEHAND_HOME: "", VIBE_ATLAS_PI_DIR: path.join(scratch, "pi"), PI_CODING_AGENT_DIR: "", PI_CODING_AGENT_SESSION_DIR: "", VIBE_ATLAS_JANUS_DIR: path.join(scratch, "janus"), JANUS_HOME: "", JANUS_CODING_AGENT_DIR: "", JANUS_CODING_AGENT_SESSION_DIR: "", VIBE_ATLAS_REASONIX_DIR: path.join(scratch, "reasonix"), REASONIX_HOME: "", REASONIX_STATE_HOME: "", VIBE_ATLAS_QODER_DIR: path.join(scratch, "qoder"), QODER_CONFIG_DIR: "", QODER_CLI_HOME: "", QODER_CONFIG_DIR_NAME: "", VIBE_ATLAS_QODERCN_DIR: path.join(scratch, "qodercn"), QODERCN_CONFIG_DIR: "", QODERCN_CLI_HOME: "", QODERCN_CONFIG_DIR_NAME: "", VIBE_ATLAS_DROID_DIR: path.join(scratch, "droid"), FACTORY_HOME_OVERRIDE: "", FACTORY_SESSIONS_HOME: "", VIBE_ATLAS_DEVIN_DIR: path.join(scratch, "devin"), DEVIN_SESSIONS_DIR: "", XDG_DATA_HOME: "", VIBE_ATLAS_OMP_DIR: path.join(scratch, "omp-agent"), VIBE_ATLAS_FORGE_DIR: path.join(scratch, "forge"), VIBE_ATLAS_VSCODE_DIR: path.join(scratch, "vscode"), VIBE_ATLAS_CONTINUE_DIR: path.join(scratch, "continue"), CONTINUE_GLOBAL_DIR: "", AIDER_CHAT_HISTORY_FILE: "", VIBE_ATLAS_STATE_DIR: path.join(scratch, "state") };
const run = (...args) => spawnSync(process.execPath, [entry, ...args], { encoding: "utf8", env });
const children = [];
function cleanup() {
  for (const child of children) if (child.exitCode === null) child.kill();
  fs.rmSync(scratch, { recursive: true, force: true });
}

try {
  // --- 1. text -----------------------------------------------------------------------------------
  const t0 = performance.now();
  const text = run("recap", repo);
  const ms = Math.round(performance.now() - t0);
  check("recap exits 0", text.status === 0, text.stderr.trim() || `${ms} ms`);
  const out = text.stdout;
  for (const want of [
    "Claude Code session 1111aaaa",
    "incl. 1 sub-agent",
    "Edited 5 files in 2 areas, +7 −3 lines:",
    "src/api/new.ts",
    "new",
    "committed or undone since", // src/api/c.ts: edited per the transcript, clean on disk
    "Outside this folder (1):",
    "notes.txt",
    "CLAUDE.md  (the agent's own instructions or permissions)",
    "package.json  (dependencies)",
    "git push --force origin main  (force push)",
    "Read 3 files",
    "1 search",
    "1 edit failed and changed nothing.",
    "Add --open to see these edits on the map.",
  ]) {
    check(`text says ${JSON.stringify(want)}`, out.includes(want));
  }
  check("text never lists the older session's edit", !out.includes("docs/guide.md  +"));

  // --- 2. JSON -----------------------------------------------------------------------------------
  const json = run("recap", repo, "--json");
  let data = null;
  try {
    data = JSON.parse(json.stdout);
  } catch {
    // reported below
  }
  check("--json is one JSON object", json.status === 0 && data !== null);
  check("--json: edited files, dirty marks", data?.edited?.map((f) => `${f.path}:${f.dirty}`).sort().join(",") ===
    "CLAUDE.md:false,package.json:true,src/api/a.ts:true,src/api/c.ts:false,src/api/new.ts:true", data?.edited?.map((f) => `${f.path}:${f.dirty}`));

  // --- 3. picking sessions -------------------------------------------------------------------------
  const old = run("recap", repo, "--session", "0000");
  check("--session <prefix> picks an older session", old.status === 0 && old.stdout.includes("Claude Code session 0000bbbb") && old.stdout.includes("under docs/") && old.stdout.includes("  guide.md") && !old.stdout.includes("  ./"), old.status === 0 ? old.stdout.split("\n").slice(0, 4).join(" | ") : old.stderr.trim());
  const none = run("recap", repo, "--session", "zzzz");
  check("an unknown session exits 1 and lists the newest", none.status === 1 && /No session matches "zzzz"[\s\S]*1111aaaa/.test(none.stderr), none.stderr.trim());
  const empty = spawnSync(process.execPath, [entry, "recap", scratch], { encoding: "utf8", env });
  check("a folder with no sessions says so", empty.status === 1 && empty.stderr.includes("No Claude Code, Codex, Open Interpreter, Cursor, Gemini CLI, OpenCode, MiMo Code, Copilot CLI, Cline, Roo Code, Kilo Code, Aider, Zed, Continue, VS Code Copilot Chat, Goose, Qwen Code, Kimi CLI, Crush, OpenHands, Codewhale, oh-my-pi, Forge, pi, Janus, Reasonix, FreeHand, Deep Code CLI, Mistral Vibe, Amazon Q CLI, Codebuff, jcode, Qoder CLI, Qoder CLI CN, Factory Droid CLI or Devin CLI session found"), empty.stderr.trim());
  check("... and names the folders with the newest sessions on the machine", empty.stderr.includes(`The newest sessions on this machine ran in:\n  ${repo}  (Claude Code, `), empty.stderr.trim());

  // --- 4. --open -----------------------------------------------------------------------------------
  const child = spawn(process.execPath, [entry, "recap", repo, "--open", "--companion-port", "0"], { stdio: ["ignore", "pipe", "pipe"], env });
  children.push(child);
  let printed = "";
  child.stdout.on("data", (chunk) => (printed += chunk));
  child.stderr.on("data", (chunk) => (printed += chunk));
  let link = null;
  for (let i = 0; i < 300 && !link; i++) {
    link = /http:\/\/127\.0\.0\.1:\d+\/\?t=[\w-]+[^\s]*/.exec(printed)?.[0] ?? null;
    if (!link) await sleep(100);
  }
  check("recap --open prints the recap and a link", !!link && printed.includes("Edited 5 files"), link ?? printed);
  if (link) {
    const url = new URL(link);
    check("the link focuses the folder the edits share (none here: edits at the top and in src)", !url.searchParams.has("focus"), link);
    const token = url.searchParams.get("t");
    const res = await fetch(`${url.origin}/api/highlights?t=${token}`, { headers: { Host: url.host } });
    const body = await res.json();
    const byPath = Object.fromEntries((body.highlights ?? []).map((h) => [h.path, h]));
    check("highlights: plain edits are Done", byPath["src/api/a.ts"]?.kind === "done" && byPath["src/api/new.ts"]?.kind === "done", body.highlights);
    check("highlights: package.json and CLAUDE.md are Issue", byPath["package.json"]?.kind === "issue" && byPath["CLAUDE.md"]?.kind === "issue");
    check("highlights: notes say what happened", byPath["src/api/new.ts"]?.note === "Created (Write) +2 −0" && /Worth a look: dependencies/.test(byPath["package.json"]?.note ?? ""));
    check("highlights: nothing outside the folder, no failed edit", !Object.keys(byPath).some((p) => p.includes("notes.txt") || p === "src/api/b.ts"));
    // The link is printed before the watcher starts (index.ts writes the "Live mode: ..." line once it is up):
    // wait for that line, or under load this check can race the watcher's first git status and fail.
    for (let i = 0; i < 600 && !printed.includes("Live mode") && !printed.includes("Press Ctrl+C"); i++) await sleep(50);
    const live = printed.includes("Live mode: files pulse");
    check("live mode is on, as in open", live);

    // --- 5. headless Chrome ------------------------------------------------------------------------
    if (cdpPort) {
      const target = await (await fetch(`http://127.0.0.1:${cdpPort}/json/new?${encodeURIComponent("about:blank")}`, { method: "PUT" })).json();
      const socket = new WebSocket(target.webSocketDebuggerUrl);
      const pending = new Map();
      const problems = [];
      let next = 0;
      socket.onmessage = (event) => {
        const message = JSON.parse(event.data);
        if (message.id && pending.has(message.id)) {
          const { resolve, reject } = pending.get(message.id);
          pending.delete(message.id);
          message.error ? reject(new Error(message.error.message)) : resolve(message.result);
        } else if (message.method === "Runtime.exceptionThrown") problems.push(message.params.exceptionDetails.text);
        else if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") problems.push(JSON.stringify(message.params.args));
      };
      await new Promise((resolve, reject) => {
        socket.onopen = resolve;
        socket.onerror = reject;
      });
      const send = (method, params = {}) =>
        new Promise((resolve, reject) => {
          const id = ++next;
          pending.set(id, { resolve, reject });
          socket.send(JSON.stringify({ id, method, params }));
        });
      await send("Runtime.enable");
      await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
      await send("Page.navigate", { url: link });
      let legend = "";
      for (let i = 0; i < 100; i++) {
        await sleep(200);
        const r = await send("Runtime.evaluate", { expression: "document.body.innerText", returnByValue: true });
        legend = r.result.value ?? "";
        if (/Issue/.test(legend) && /Done/.test(legend)) break;
      }
      check("the page shows Done and Issue in its legend", /Done/.test(legend) && /Issue/.test(legend), legend.slice(0, 300));
      await sleep(800);
      const png = await send("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(shot, Buffer.from(png.data, "base64"));
      check("no console error or exception in the page", problems.length === 0, problems);
      console.log(`screenshot: ${shot}`);
      await fetch(`http://127.0.0.1:${cdpPort}/json/close/${target.id}`).catch(() => {});
      socket.close();
    }
  }
  child.kill();

  // --- 6. files changed by shell commands ------------------------------------------------------------
  const cmdRepo = path.join(scratch, "cmd-repo");
  const cmdGit = (...args) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: cmdRepo, stdio: "ignore" });
  const cmdWrite = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(cmdRepo, rel)), { recursive: true });
    fs.writeFileSync(path.join(cmdRepo, rel), text);
  };
  fs.mkdirSync(cmdRepo);
  cmdGit("init", "-q", "-b", "main");
  cmdWrite("src/app.ts", "export const a = 1;\n");
  cmdWrite("package.json", "{}\n");
  cmdWrite("package-lock.json", "{}\n");
  cmdGit("add", "-A");
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "commit", "-q", "-m", "init"], {
    cwd: cmdRepo,
    stdio: "ignore",
    env: { ...process.env, GIT_COMMITTER_DATE: "2026-01-01T00:00:00Z", GIT_AUTHOR_DATE: "2026-01-01T00:00:00Z" },
  });
  cmdWrite("src/app.ts", "export const a = 2;\n");
  cmdWrite("package.json", '{"dependencies":{"left-pad":"1"}}\n');
  cmdWrite("package-lock.json", '{"lockfileVersion":3}\n');
  cmdWrite("src/gen/types.ts", "export type Id = string;\n");
  const now = Date.now();
  const iso = (ms) => new Date(ms).toISOString();
  const cmdFolder = path.join(config, "projects", cmdRepo.replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(cmdFolder, { recursive: true });
  const cmdCall = (name, input, at, result) => call(name, input, iso(at), result, "2222cccc-cmd").map((l) => l.replaceAll(JSON.stringify(repo), JSON.stringify(cmdRepo)));
  fs.writeFileSync(
    path.join(cmdFolder, "2222cccc-cmd.jsonl"),
    [
      ...cmdCall("Edit", { file_path: path.join(cmdRepo, "src/app.ts") }, now - 120_000, { toolUseResult: patch(1, 1) }),
      ...cmdCall("Bash", { command: "npm install left-pad --registry https://u:s3cretpassword@registry.example/" }, now - 60_000, { toolUseResult: { stdout: "" } }),
      ...cmdCall("Bash", { command: "node codegen.js > src/gen/types.ts" }, now - 5_000, { toolUseResult: { stdout: "" } }),
    ].join("\n") + "\n",
  );
  const cmdText = run("recap", cmdRepo);
  for (const want of [
    "Changed by commands, not by edit tools (3), from git:",
    "likely from: npm install left-pad",
    "new; named in: node codegen.js > src/gen/types.ts",
    "package.json  (dependencies; changed by a command)",
    "you or another program could have too",
  ]) {
    check(`commands: text says ${JSON.stringify(want)}`, cmdText.status === 0 && cmdText.stdout.includes(want), cmdText.status === 0 ? undefined : cmdText.stderr.trim());
  }
  check("commands: the tool edit is not listed again, the secret is masked", !/Changed by commands[\s\S]*src\/app\.ts/.test(cmdText.stdout) && !cmdText.stdout.includes("s3cretpassword"), cmdText.stdout);
  const cmdJson = JSON.parse(run("recap", cmdRepo, "--json").stdout || "{}");
  check("commands: --json has byCommands", cmdJson.byCommands?.files?.map((f) => f.path).sort().join(",") === "package-lock.json,package.json,src/gen/types.ts", cmdJson.byCommands);
  const cmdOpen = spawn(process.execPath, [entry, "recap", cmdRepo, "--open", "--no-live", "--companion-port", "0"], { stdio: ["ignore", "pipe", "pipe"], env });
  children.push(cmdOpen);
  let cmdPrinted = "";
  cmdOpen.stdout.on("data", (chunk) => (cmdPrinted += chunk));
  let cmdLink = null;
  for (let i = 0; i < 300 && !cmdLink; i++) {
    cmdLink = /http:\/\/127\.0\.0\.1:\d+\/\?t=[\w-]+[^\s]*/.exec(cmdPrinted)?.[0] ?? null;
    if (!cmdLink) await sleep(100);
  }
  if (cmdLink) {
    const url = new URL(cmdLink);
    const body = await (await fetch(`${url.origin}/api/highlights?t=${url.searchParams.get("t")}`)).json();
    const byPath = Object.fromEntries((body.highlights ?? []).map((h) => [h.path, h]));
    check(
      "commands: --open marks them (manifests as Issue, the generated file as Done)",
      byPath["package.json"]?.kind === "issue" && byPath["src/gen/types.ts"]?.kind === "done" && /Changed by a command/.test(byPath["src/gen/types.ts"]?.note ?? ""),
      body.highlights,
    );
  } else check("commands: recap --open prints a link", false, cmdPrinted);
  cmdOpen.kill();

  // --- 7. Codex --------------------------------------------------------------------------------------
  const day = path.join(scratch, "codex", "sessions", "2026", "12", "19");
  fs.mkdirSync(day, { recursive: true });
  const envelope = (...lines) => ["*** Begin Patch", ...lines, "*** End Patch"].join("\n");
  const item = (at, payload) => JSON.stringify({ timestamp: iso(at), type: "response_item", payload });
  const exec = (at, id, patchText) => item(at, { type: "custom_tool_call", call_id: id, name: "exec", input: `const patch = ${JSON.stringify(patchText)};\ntext(await tools.apply_patch(patch));` });
  const codexId = "019b0000-check-0000-0000-000000000001";
  fs.writeFileSync(
    path.join(day, `rollout-2026-12-19T09-00-00-${codexId}.jsonl`),
    [
      JSON.stringify({ timestamp: iso(now - 90_000), type: "session_meta", payload: { id: codexId, cwd: cmdRepo, timestamp: iso(now - 90_000) } }),
      exec(now - 80_000, "p1", envelope(`*** Update File: ${path.join(cmdRepo, "src/app.ts")}`, "-export const a = 1;", "+export const a = 2;")),
      item(now - 79_000, { type: "custom_tool_call_output", call_id: "p1", output: [{ type: "input_text", text: "Script completed\n" }] }),
      exec(now - 70_000, "p2", envelope("*** Update File: src/missing.ts", "-x", "+y")),
      item(now - 69_000, { type: "custom_tool_call_output", call_id: "p2", output: [{ type: "input_text", text: "Script failed\nScript error: apply_patch verification failed: Failed to find expected lines" }] }),
      item(now - 60_000, { type: "function_call", call_id: "c1", name: "exec_command", arguments: JSON.stringify({ cmd: "npm install left-pad" }) }),
      item(now - 1_000, { type: "function_call", call_id: "c2", name: "exec_command", arguments: JSON.stringify({ cmd: "node codegen.js > src/gen/types.ts" }) }),
    ].join("\n") + "\n",
  );
  const codex = run("recap", cmdRepo, "--agent", "codex");
  check(
    "codex: recap --agent codex reads the rollout",
    codex.status === 0 && codex.stdout.includes(`Codex session ${codexId.slice(0, 8)}`) && /Edited 1 file.*\+1 −1/s.test(codex.stdout) && codex.stdout.includes("1 edit failed and changed nothing.") && codex.stdout.includes("Changed by commands, not by edit tools (3)"),
    codex.status === 0 ? codex.stdout : codex.stderr.trim(),
  );
  const newest = run("recap", cmdRepo);
  check("codex: the default picks the newest session of either agent", newest.status === 0 && newest.stdout.includes("Codex session"), newest.stdout.split("\n")[0]);
  const claudeOnly = run("recap", cmdRepo, "--agent", "claude");
  check("codex: --agent claude still reads Claude Code's", claudeOnly.status === 0 && claudeOnly.stdout.includes("Claude Code session 2222cccc"), claudeOnly.stdout.split("\n")[0]);

  // --- 8. sessions -----------------------------------------------------------------------------------
  const listed = run("sessions", repo);
  check("sessions exits 0", listed.status === 0, listed.stderr.trim());
  const rowOne = /\n\s+1\s+2026-12-17 \d\d:\d\d\s+9 min\s+Claude Code\s+5\s+1\s+0\s+4\s+5 files edited in src, \(top level\)/;
  check("sessions: the newest row (5 edited, 1 new, 0 by commands, 4 flags, a title from the edits)", rowOne.test(listed.stdout), listed.stdout);
  check("sessions: the older row is #2", /\n\s+2\s+2026-12-16 \d\d:\d\d\s+\S+ \S+\s+Claude Code\s+1\s+0\s+0\s+0\s+1 file edited in docs/.test(listed.stdout), listed.stdout);
  check("sessions: no prompt unless asked", !listed.stdout.includes("add a thing") && listed.stdout.includes("--prompts adds"));
  const withPrompts = run("sessions", repo, "--prompts", "--json");
  const promptRows = JSON.parse(withPrompts.stdout || "{}").rows ?? [];
  check("sessions --prompts --json: the first prompt on its row", promptRows[0]?.prompt === "add a thing" && promptRows[0]?.index === 1, promptRows[0]);
  const second = run("recap", repo, "2");
  check("recap <dir> 2 picks the older session", second.status === 0 && second.stdout.includes("Claude Code session 0000bbbb"), second.stdout.split("\n")[0] || second.stderr.trim());
  const third = run("recap", repo, "3");
  check("recap <dir> 3: there is no #3, and it says so", third.status === 1 && third.stderr.includes("so there is no #3"), third.stderr.trim());

  // --- 9. export -------------------------------------------------------------------------------------
  const exported = path.join(scratch, "out", "recap.html");
  fs.mkdirSync(path.dirname(exported));
  const exp = run("recap", repo, "--export", exported);
  const html = fs.existsSync(exported) ? fs.readFileSync(exported, "utf8") : "";
  check("recap --export writes the file and says so", exp.status === 0 && html.length > 1000 && exp.stdout.includes("Wrote ") && exp.stdout.includes("secrets masked"), exp.stderr.trim());
  check("export: the recap and the replay", html.includes("src/api/new.ts") && html.includes("1 command: force push") && html.includes('id="track"') && html.includes("CLAUDE.md (the agent"), html.slice(0, 200));
  check("export: the edit outside the folder, relative to it", html.includes("../elsewhere/notes.txt (outside this folder)"), html.match(/[^>]*notes\.txt[^<]*/g));
  check("export: no prompt, command line, home or scratch path, nothing to load", !html.includes("add a thing") && !html.includes("git push") && !html.includes(scratch) && !html.includes(os.homedir()) && !/\s(src|href)=|https?:\/\//.test(html));
  const expJson = run("recap", repo, "--json", "--export", path.join(scratch, "out", "again.html"));
  let expData = null;
  try {
    expData = JSON.parse(expJson.stdout);
  } catch {
    // reported below
  }
  check("export with --json: stdout stays one JSON object, the note goes to stderr", expData?.session === "1111aaaa-main" && expJson.stderr.includes("Wrote "), expJson.stdout.slice(0, 120));
  check("export: a CSP by hash, no unsafe-inline", /default-src 'none'; script-src 'sha256-[^']+'; style-src 'sha256-[^']+'/.test(html) && !html.includes("unsafe-inline"));

  // --- 10. sessions --open ---------------------------------------------------------------------------------
  const browse = spawn(process.execPath, [entry, "sessions", repo, "--open", "--no-live", "--companion-port", "0"], { stdio: ["ignore", "pipe", "pipe"], env });
  children.push(browse);
  let browsePrinted = "";
  browse.stdout.on("data", (chunk) => (browsePrinted += chunk));
  browse.stderr.on("data", (chunk) => (browsePrinted += chunk));
  let browseLink = null;
  for (let i = 0; i < 300 && !browseLink; i++) {
    browseLink = /http:\/\/127\.0\.0\.1:\d+\/\?t=[\w-]+[^\s]*/.exec(browsePrinted)?.[0] ?? null;
    if (!browseLink) await sleep(100);
  }
  check("sessions --open prints the list and a link", !!browseLink && browsePrinted.includes("Sessions in my project") && browsePrinted.includes("pick one to see its recap and replay"), browseLink ?? browsePrinted);
  if (browseLink) {
    const url = new URL(browseLink);
    const api = async (p) => (await fetch(`${url.origin}${p}${p.includes("?") ? "&" : "?"}t=${url.searchParams.get("t")}`)).json();
    const atlas = await api("/api/atlas");
    check("/api/atlas names the session on the map (its row, no prompt) and carries its replay", atlas.sessions?.current?.id === "1111aaaa-main" && atlas.sessions.current.index === 1 && atlas.sessions.current.flags === 4 && !("prompt" in atlas.sessions.current) && atlas.replay?.events?.length > 0, atlas.sessions);
    const shownReview = atlas.sessions?.current?.review;
    check(
      "/api/atlas: the shown session's row carries its checklist (no command line); list rows do not",
      shownReview?.items?.length > 0 && shownReview.look > 0 && !JSON.stringify(shownReview).includes("git push"),
      shownReview,
    );
    const rows = await api("/api/sessions");
    check("/api/sessions: list rows carry no checklist", Array.isArray(rows.rows) && rows.rows.every((r) => !("review" in r)), rows.rows?.map((r) => Object.keys(r)));
    check("/api/sessions: both rows, the newest shown, no prompt", rows.rows?.length === 2 && rows.current === "1111aaaa-main" && !JSON.stringify(rows).includes("add a thing") && !JSON.stringify(rows).includes('"prompt"'), rows);
    const before = (await api("/api/highlights")).highlights.map((h) => h.path).sort().join(",");
    const picked = await api("/api/session?id=0000bbbb-old");
    const after = (await api("/api/highlights")).highlights.map((h) => h.path).sort().join(",");
    check("picking the older session moves the marks and the replay to it", before.includes("src/api/new.ts") && after === "docs/guide.md" && picked.replay?.events?.length === 1 && picked.session === "0000bbbb-old" && picked.row?.index === 2, { before, after, events: picked.replay?.events?.length, row: picked.row });
    check("the next map read carries the picked session's replay", (await api("/api/atlas")).replay?.events?.length === 1);
    const bad = await fetch(`${url.origin}/api/session?id=../x&t=${url.searchParams.get("t")}`);
    check("/api/session refuses an id that is not one", bad.status === 400);
    await api("/api/session?id=1111aaaa-main");

    // --- 11. headless Chrome (playwright-core) -------------------------------------------------------
    if (cdpPort) {
      const { createRequire } = await import("node:module");
      let chromium = null;
      for (const base of [import.meta.url, path.join(process.cwd(), "x.js"), path.join(os.homedir(), "x.js")]) {
        try {
          chromium = createRequire(base)("playwright-core").chromium;
          break;
        } catch {
          // next
        }
      }
      check("playwright-core is available for the Chrome steps", !!chromium);
      if (chromium) {
        const browser = await chromium.launch({ channel: "chrome", headless: true });
        try {
          const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
          const problems = [];
          page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
          page.on("pageerror", (e) => problems.push(String(e)));
          const asked = [];
          page.on("request", (r) => asked.push(new URL(r.url()).pathname));
          await page.goto(browseLink);
          await page.waitForSelector("[data-testid=sessions] .sessions-toggle:not(:disabled)", { timeout: 20_000 });
          const current = await page.textContent(".sessions-current");
          check("page: names the session on the map, from the first map read", /#1 · Claude Code · 2026-12-17/.test(current ?? "") && /5 files edited in src/.test(current ?? ""), current);
          // "Before you trust it": the shown session's checklist, collapsed until asked for.
          const reviewButton = (await page.textContent(".sessions-review-toggle")) ?? "";
          check("page: the session bar says what to look at before trusting the session", reviewButton === "Before you trust it: 5 to look at", reviewButton);
          await page.click(".sessions-review-toggle");
          const reviewItems = await page.$$eval(".sessions-review li", (lis) => lis.map((li) => li.textContent ?? ""));
          check(
            "page: the checklist lists each question with its status, and no command line",
            reviewItems.length === 6 && reviewItems[5].startsWith("NoteWhere it struggled") && reviewItems.some((t) => t.startsWith("LookNo risky commands: force push (1).")) && reviewItems.some((t) => t.startsWith("LookStayed in the folder")) && !reviewItems.join(" ").includes("git push"),
            reviewItems,
          );
          await page.screenshot({ path: shot.replace(/\.png$/, "-review.png") });
          // Accessibility of the open checklist (WCAG A/AA, as ui-check-views), light and dark; then a phone.
          const axeSource = fs.readFileSync(fileURLToPath(new URL("../../node_modules/axe-core/axe.min.js", import.meta.url)), "utf8");
          await page.addScriptTag({ content: axeSource });
          const axeRun = () =>
            page.evaluate(async () => {
              const results = await globalThis.axe.run(document.querySelector("[data-testid=sessions]"), { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa"] }, resultTypes: ["violations"] });
              return results.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes[0]?.target?.join(" ") ?? ""}`);
            });
          const axeLight = await axeRun();
          check("page: axe finds no WCAG A/AA violation in the session bar with the checklist open (light)", axeLight.length === 0, axeLight);
          await page.emulateMedia({ colorScheme: "dark" });
          await page.waitForTimeout(300);
          const axeDark = await axeRun();
          check("page: ... and in the dark theme", axeDark.length === 0, axeDark);
          await page.screenshot({ path: shot.replace(/\.png$/, "-review-dark.png") });
          await page.setViewportSize({ width: 390, height: 844 });
          await page.waitForTimeout(300);
          const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
          check("page: at 390 px the session bar and checklist fit the width", fits);
          await page.screenshot({ path: shot.replace(/\.png$/, "-review-phone.png") });
          await page.setViewportSize({ width: 1280, height: 800 });
          await page.emulateMedia({ colorScheme: "light" });
          await page.keyboard.press("Escape");
          check("page: Escape closes the checklist", (await page.getAttribute(".sessions-review-toggle", "aria-expanded")) === "false");
          await page.waitForTimeout(1500);
          check("page: the list is not read until it is opened", !asked.includes("/api/sessions"), asked);
          await page.click(".sessions-toggle");
          await page.waitForSelector(".sessions-list button", { timeout: 20_000 });
          const buttons = await page.$$eval(".sessions-list button", (bs) => bs.map((b) => [b.dataset.id, b.getAttribute("aria-current")]));
          check("page: the list has both sessions, the shown one marked current", buttons.length === 2 && buttons[0][1] === "true" && buttons[1][0] === "0000bbbb-old", buttons);
          await page.click('.sessions-list button[data-id="0000bbbb-old"]');
          await page.waitForFunction(() => /#2 · Claude Code/.test(document.querySelector(".sessions-current")?.textContent ?? ""), null, { timeout: 20_000 });
          await page.waitForFunction(() => /guide\.md/.test(document.querySelector("#legend")?.textContent ?? "") && !/new\.ts/.test(document.querySelector("#legend")?.textContent ?? ""), null, { timeout: 20_000 }).catch(() => {});
          const legend = (await page.textContent("#legend")) ?? "";
          check("page: picking the older session lights its file, not the newer one's", legend.includes("guide.md") && !legend.includes("new.ts"), legend.slice(0, 200));
          const replay = await page.$$eval("[data-testid=replay]", (r) => r.length);
          check("page: one replay bar, for the picked session", replay === 1, replay);
          await page.screenshot({ path: shot.replace(/\.png$/, "-sessions.png") });
          check("page: no console error", problems.length === 0, problems);

          // The exported file, opened from disk.
          const file = await browser.newPage({ viewport: { width: 1000, height: 800 } });
          const fileProblems = [];
          const requests = [];
          file.on("console", (m) => (m.type() === "error" || m.type() === "warning") && fileProblems.push(m.text()));
          file.on("pageerror", (e) => fileProblems.push(String(e)));
          file.on("request", (r) => requests.push(r.url()));
          await file.goto(`file://${exported}`);
          const hasJs = await file.evaluate(() => document.documentElement.className.includes("has-js"));
          check("export in Chrome: its script ran under its own CSP", hasJs, fileProblems);
          await file.click("#play");
          await file.waitForFunction(() => document.querySelector("#play")?.textContent === "Play", null, { timeout: 15_000 }).catch(() => {});
          const lit = await file.$$eval("tr.done", (rows) => rows.length);
          const now = (await file.textContent("#now")) ?? "";
          check("export in Chrome: play runs the session to the end, every edited row marked", lit >= 4 && /\(\d+ of \d+\)/.test(now), { lit, now });
          await file.screenshot({ path: shot.replace(/\.png$/, "-export.png"), fullPage: true });
          check("export in Chrome: no console error or warning, no request but the file", fileProblems.length === 0 && requests.length === 1 && requests[0].startsWith("file://"), { fileProblems, requests });
        } finally {
          await browser.close();
        }
      }
    }
  }
  browse.kill();

  // --- 12. non-ASCII names, an earlier deletion, a patch in a document ---------------------------------
  const nameRepo = path.join(scratch, "names-repo");
  const nameGit = (...args) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], {
      cwd: nameRepo,
      stdio: "ignore",
      env: { ...process.env, GIT_COMMITTER_DATE: "2026-01-01T00:00:00Z", GIT_AUTHOR_DATE: "2026-01-01T00:00:00Z" },
    });
  const nameWrite = (rel, text, at) => {
    fs.mkdirSync(path.dirname(path.join(nameRepo, rel)), { recursive: true });
    fs.writeFileSync(path.join(nameRepo, rel), text);
    if (at) fs.utimesSync(path.join(nameRepo, rel), at, at);
  };
  fs.mkdirSync(nameRepo);
  nameGit("init", "-q", "-b", "main");
  for (const rel of ["docs/ü.md", "src/文件.ts", "src/gone.ts", "src/keep.ts"]) nameWrite(rel, "one\n");
  nameGit("add", "-A");
  nameGit("commit", "-q", "-m", "init");
  const t = Date.now();
  const earlier = new Date(t - 2 * 3_600_000);
  // A person, two hours before: edits docs/ü.md and deletes src/gone.ts.
  nameWrite("docs/ü.md", "one\ntwo\n", earlier);
  fs.rmSync(path.join(nameRepo, "src/gone.ts"));
  fs.utimesSync(path.join(nameRepo, "src"), earlier, earlier);
  fs.utimesSync(path.join(nameRepo, "docs"), earlier, earlier);
  // The session, just now: a new file in src/ (which moves the folder's time) and an Edit of src/文件.ts.
  nameWrite("src/new.ts", "n\n");
  nameWrite("src/文件.ts", "uno\n");
  const nameFolder = path.join(config, "projects", nameRepo.replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(nameFolder, { recursive: true });
  const nameCall = (name, input, at, result) => call(name, input, iso(at), result, "3333dddd-names").map((l) => l.replaceAll(JSON.stringify(repo), JSON.stringify(nameRepo)));
  fs.writeFileSync(
    path.join(nameFolder, "3333dddd-names.jsonl"),
    [
      ...nameCall("Write", { file_path: path.join(nameRepo, "src/new.ts"), content: "n\n" }, t - 240_000, { toolUseResult: { type: "create", ...patch(1, 0) } }),
      ...nameCall("Edit", { file_path: path.join(nameRepo, "src/文件.ts") }, t - 180_000, { toolUseResult: patch(1, 1) }),
      ...nameCall("Read", { file_path: path.join(nameRepo, "src/keep.ts") }, t - 60_000, { toolUseResult: { type: "text" } }),
    ].join("\n") + "\n",
  );
  const names = run("recap", nameRepo, "--agent", "claude");
  check(
    "names: a non-ASCII file the Edit touched is not listed again, nor one a person edited earlier",
    names.status === 0 && !names.stdout.includes("Changed by commands") && names.stdout.includes("1 file already uncommitted before the session") && !/\\\d{3}/.test(names.stdout),
    names.status === 0 ? names.stdout : names.stderr.trim(),
  );
  check("names: a deletion two hours earlier is uncertain, not listed", names.stdout.includes("Not listed, uncertain: 1 deleted file no command of the session names (src/gone.ts)"), names.stdout);
  const nameRows = JSON.parse(run("sessions", nameRepo, "--agent", "claude", "--json").stdout || "{}").rows ?? [];
  check("names: sessions counts 0 files changed by commands", nameRows[0]?.byCommands === 0 && nameRows[0]?.edited === 2, nameRows[0]);
  const docId = "019b0000-check-0000-0000-000000000002";
  fs.writeFileSync(
    path.join(day, `rollout-2026-12-19T10-00-00-${docId}.jsonl`),
    [
      JSON.stringify({ timestamp: iso(t - 30_000), type: "session_meta", payload: { id: docId, cwd: nameRepo, timestamp: iso(t - 30_000) } }),
      item(t - 20_000, { type: "function_call", call_id: "h1", name: "exec_command", arguments: JSON.stringify({ cmd: `cat > docs/howto.md <<'EOF'\n${envelope("*** Update File: NOT-A-REAL-EDIT.ts", "-a", "+b")}\nEOF` }) }),
      item(t - 10_000, { type: "function_call", call_id: "h2", name: "exec_command", arguments: JSON.stringify({ cmd: `apply_patch <<'EOF'\n${envelope("*** Update File: src/keep.ts", "-one", "+two")}\nEOF` }) }),
    ].join("\n") + "\n",
  );
  const doc = run("recap", nameRepo, "--agent", "codex", "--json");
  const docRecap = JSON.parse(doc.stdout || "{}");
  check(
    "codex: a heredoc writing a document with an example patch is a command, not an edit",
    doc.status === 0 && docRecap.edited?.map((f) => f.path).join(",") === "src/keep.ts" && !doc.stdout.includes("NOT-A-REAL-EDIT") && docRecap.commands === 1,
    docRecap.edited ?? doc.stderr.trim(),
  );

  // --- 13. the review checklist, a subfolder, Markdown for a pull request (2026-12-20) ---------------
  const reviewRepo = path.join(scratch, "review repo");
  fs.mkdirSync(path.join(reviewRepo, "src", "lib"), { recursive: true });
  fs.mkdirSync(path.join(reviewRepo, "tests"));
  fs.writeFileSync(path.join(reviewRepo, "src", "app.ts"), "export const a = 1;\n");
  fs.writeFileSync(path.join(reviewRepo, "tests", "app.test.ts"), "it('a', () => {});\n");
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "init", "-q", "-b", "main"], { cwd: reviewRepo, stdio: "ignore" });
  const reviewFolder = path.join(config, "projects", reviewRepo.replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(reviewFolder, { recursive: true });
  const rcall = (name, input, at, result) => call(name, input, at, result, "4444eeee-review").map((l) => l.replaceAll(JSON.stringify(repo), JSON.stringify(reviewRepo)));
  const lines = (plus, minus) => ({ structuredPatch: [{ lines: [...minus.map((l) => `-${l}`), ...plus.map((l) => `+${l}`)] }] });
  const firstEdit = rcall("Edit", { file_path: path.join(reviewRepo, "src/app.ts") }, "2026-12-20T01:00:00.000Z", { toolUseResult: lines(["export const b = 2;"], []) });
  // Recent Claude Code versions repeat each call in an api-request-blob entry: counted once.
  const blob = JSON.stringify({ type: "api-request-blob", message: JSON.parse(firstEdit[0]).message });
  const failing = rcall("Bash", { command: "npm test" }, "2026-12-20T01:02:00.000Z", { error: true });
  failing[1] = failing[1].replace('"content":"ok"', '"content":"Exit code 1\\nTests: 1 failed, 1 total"');
  fs.writeFileSync(
    path.join(reviewFolder, "4444eeee-review.jsonl"),
    [
      ...firstEdit,
      blob,
      ...rcall("Edit", { file_path: path.join(reviewRepo, "tests/app.test.ts") }, "2026-12-20T01:01:00.000Z", { toolUseResult: lines(["it.skip('a', () => {});"], ["it('a', () => {});"]) }),
      ...failing,
      ...rcall("Bash", { command: "npm test 2>&1 | tail -5" }, "2026-12-20T01:03:00.000Z", { toolUseResult: { stdout: "" } }),
      ...rcall("Edit", { file_path: path.join(reviewRepo, "src/app.ts") }, "2026-12-20T01:04:00.000Z", { toolUseResult: lines(["export const c = 3;"], []) }),
    ].join("\n") + "\n",
  );
  const sub = spawnSync(process.execPath, [entry, "recap", path.join(reviewRepo, "src", "lib")], { encoding: "utf8", env });
  check("review: recap in a subfolder uses the nearest folder above with sessions, and says so", sub.status === 0 && sub.stderr.includes("using the nearest folder above with sessions") && sub.stdout.includes("Claude Code session 4444eeee"), sub.stderr.trim() || sub.stdout.split("\n")[0]);
  for (const want of [
    "Before you trust it (2 to look at, 4 fine):",
    "  ! Tests passed after the last code edit: How the last test run ended is unknown: a pipe, ; or || after it hides its exit code (2 test runs in all). The last run with a known outcome failed (the test runner's summary), and 1 code file changed after it. src/app.ts.  [npm test 2>&1 | tail -5]",
    "  ✓ Tests changed along with the code: 1 code file and 1 test file changed.",
    "  ! Tests not weakened: tests/app.test.ts: 1 skip added.",
    "src/app.ts",
    "2 edits",
  ]) check(`review: text says ${JSON.stringify(want)}`, sub.stdout.includes(want), sub.stdout.split("\n").slice(0, 12).join("\n"));
  check("review: the api-request-blob copy is not counted (5 tool calls, src/app.ts 2 edits)", sub.stdout.includes(": 5 tool calls.") && !sub.stdout.includes("3 edits"), sub.stdout.split("\n")[0]);
  const md = run("recap", path.join(reviewRepo, "src"), "--markdown");
  check(
    "review: --markdown prints the checklist for a pull request, no command line",
    md.status === 0 && md.stdout.startsWith("### Claude Code session review, 4 min, 5 tool calls") && md.stdout.includes("| **Look** | Tests not weakened | tests/app.test.ts: 1 skip added. |") && !md.stdout.includes("npm test") && !md.stdout.includes(scratch),
    md.status === 0 ? md.stdout.split("\n").slice(0, 10).join("\n") : md.stderr.trim(),
  );
  const mdFile = path.join(scratch, "out", "review.md");
  const mdExp = run("recap", reviewRepo, "--export", mdFile);
  const mdText = fs.existsSync(mdFile) ? fs.readFileSync(mdFile, "utf8") : "";
  check("review: --export review.md writes the same Markdown and says so", mdExp.status === 0 && mdText === md.stdout && mdExp.stdout.includes("as Markdown for a pull request"), mdExp.stderr.trim() || mdExp.stdout.slice(-200));
  const reviewJson = JSON.parse(run("recap", reviewRepo, "--json").stdout || "{}");
  check("review: --json carries the checklist and the check runs", reviewJson.review?.look === 2 && reviewJson.review?.ok === 4 && reviewJson.checks?.map((c) => `${c.kind}:${c.outcome}`).join(",") === "test:fail,test:unknown", { review: reviewJson.review?.items?.map((i) => i.id + ":" + i.status), checks: reviewJson.checks });

  // --- 14. a failed test run marked as an error is a failed test run (2026-12-20) --------------------
  const fixtures = path.join(here, "..", "..", "backend", "tests", "fixtures");
  const newRepo = (name) => {
    const dir = path.join(scratch, name);
    fs.mkdirSync(path.join(dir, "src"), { recursive: true });
    fs.writeFileSync(path.join(dir, "src", "sum.ts"), "export function sum(a: number, b: number) {\n  return Math.round((a + b) * 100) / 100;\n}\n");
    execFileSync("git", ["-c", "commit.gpgsign=false", "init", "-q", "-b", "main"], { cwd: dir, stdio: "ignore" });
    return dir;
  };
  const inRepo = (file, dir) => fs.readFileSync(path.join(fixtures, file), "utf8").replaceAll("/work/app", JSON.stringify(dir).slice(1, -1));
  const failedRepo = newRepo("failed run repo");
  const failedFolder = path.join(config, "projects", failedRepo.replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(failedFolder, { recursive: true });
  // The QA shape: the runner's output marked as an error, with no "Exit code 1" line and no toolUseResult.
  const qaShape = inRepo("claude-bash-failed-test.jsonl", failedRepo)
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const entry = JSON.parse(line);
      const block = entry.message?.content?.find?.((b) => b?.type === "tool_result" && b.tool_use_id === "toolu_02Test");
      if (block) {
        block.content = block.content.replace(/^Exit code 1\n/, "");
        delete entry.toolUseResult;
      }
      return JSON.stringify(entry);
    });
  fs.writeFileSync(path.join(failedFolder, "7f3c2a10-4b1e-4c55-9d2a-0e6f1b2c3d4e.jsonl"), qaShape.join("\n") + "\n");
  const failedJson = JSON.parse(run("recap", failedRepo, "--json").stdout || "{}");
  const failedTests = failedJson.review?.items?.find((i) => i.id === "tests");
  check(
    "failed run: a Claude Code test run marked as an error, with no exit code line, is a failed test run; refused calls are not runs",
    failedJson.checks?.map((c) => `${c.kind}:${c.outcome}:${c.command}`).join(",") === "test:fail:npm test" && failedTests?.status === "look" && failedTests?.detail === "The last test run failed (the test runner's summary).",
    { checks: failedJson.checks, tests: failedTests },
  );
  const failedText = run("recap", failedRepo);
  check("failed run: the text names the failed run, not \"No test command ran\"", failedText.status === 0 && failedText.stdout.includes("The last test run failed") && !failedText.stdout.includes("No test command ran"), failedText.stdout.split("\n").slice(0, 14).join("\n"));
  const codexRepo = newRepo("codex failed run repo");
  const codexDay = path.join(scratch, "codex", "sessions", "2026", "12", "20");
  fs.mkdirSync(codexDay, { recursive: true });
  fs.writeFileSync(path.join(codexDay, "rollout-2026-12-20T10-00-00-0199aa00-0000-7000-8000-00000000c0de.jsonl"), inRepo("codex-exec-failed-test.jsonl", codexRepo));
  const codexJson = JSON.parse(run("recap", codexRepo, "--agent", "codex", "--json").stdout || "{}");
  check(
    "failed run: a Codex test run that ends in a write_stdin poll is a failed test run; a command Codex could not start is not a run",
    codexJson.checks?.map((c) => `${c.kind}:${c.outcome}`).join(",") === "test:fail,lint:fail" && codexJson.review?.items?.find((i) => i.id === "tests")?.detail === "The last test run failed (the test runner's summary).",
    { checks: codexJson.checks },
  );

  // --- 15. a Cursor agent session (2026-12-20) -------------------------------------------------------
  const cursorRepo = newRepo("cursor repo");
  const cursorName = cursorRepo.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const cursorId = "c0c0c0c0-0000-4000-8000-00000000c0de";
  const cursorFolder = path.join(scratch, "cursor", "projects", cursorName, "agent-transcripts", cursorId);
  fs.mkdirSync(cursorFolder, { recursive: true });
  fs.writeFileSync(path.join(cursorFolder, `${cursorId}.jsonl`), inRepo("cursor-agent-session.jsonl", cursorRepo));
  const cursorJson = JSON.parse(run("recap", cursorRepo, "--json").stdout || "{}");
  const cursorItem = (id) => cursorJson.review?.items?.find((i) => i.id === id);
  check(
    "cursor: recap reads a Cursor transcript; the test outcome is unknown with the reason; skip, CI file and force push flagged",
    cursorJson.source === "cursor" && cursorJson.edited?.length === 5 && cursorItem("tests")?.status === "unknown" && /Cursor's transcript records the command, not its output or exit code\. 1 code file changed after it\./.test(cursorItem("tests")?.detail ?? "") && cursorItem("tests-weakened")?.status === "look" && cursorItem("sensitive")?.status === "look" && cursorItem("commands")?.status === "look",
    { source: cursorJson.source, items: cursorJson.review?.items },
  );
  const cursorList = run("sessions", cursorRepo);
  check("cursor: sessions lists it as Cursor", cursorList.status === 0 && /\bCursor\b/.test(cursorList.stdout) && cursorList.stdout.includes("5 files edited"), cursorList.stdout || cursorList.stderr);
  const cursorText = run("recap", cursorRepo, "--agent", "cursor");
  check("cursor: --agent cursor, and the text says what Cursor's transcript cannot tell", cursorText.status === 0 && cursorText.stdout.includes("Cursor session c0c0c0c0") && cursorText.stdout.includes("whether commands and test runs passed is unknown"), cursorText.stdout.split("\n").slice(0, 6).join("\n"));

  // --- 16. a pull request's range, as the GitHub Action runs it (2026-12-21) -------------------------
  const prRepo = path.join(scratch, "pr repo");
  fs.mkdirSync(prRepo);
  const pg = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: prRepo, encoding: "utf8" }).trim();
  const pw = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(prRepo, rel)), { recursive: true });
    fs.writeFileSync(path.join(prRepo, rel), text);
  };
  pg("init", "-q", "-b", "main");
  pw("src/sum.js", "export const sum = (a, b) => a + b;\n");
  pw("tests/sum.test.js", 'it("adds", () => {});\nit("negatives", () => {});\n');
  pg("add", "-A");
  pg("commit", "-q", "-m", "base");
  pg("checkout", "-q", "-b", "agent/fix");
  pw("src/sum.js", "export const sum = (a, b) => Number(a) + Number(b);\n");
  pg("commit", "-q", "-am", "fix");
  pg("checkout", "-q", "main");
  pw("README.md", "# r\n");
  pg("add", "-A");
  pg("commit", "-q", "-m", "main moves on");
  pg("checkout", "-q", "agent/fix");
  pg("merge", "-q", "--no-edit", "main");
  pw("tests/sum.test.js", 'it("adds", () => {});\nit.skip("negatives", () => {});\n');
  pw(".github/workflows/ci.yml", "on: push\n");
  pg("add", "-A");
  pg("commit", "-q", "-m", "skip and ci");
  const prJson = JSON.parse(run("recap", prRepo, "--git", "--base", "main", "--json").stdout || "{}");
  check(
    "pull request: --base main counts the branch's commits (a merge of main included, main's README not), skip and CI flagged",
    prJson.range?.commits === 3 && prJson.range?.merges === 1 && prJson.edited?.map((f) => f.path).sort().join(",") === ".github/workflows/ci.yml,src/sum.js,tests/sum.test.js" && prJson.review?.items?.find((i) => i.id === "tests-weakened")?.status === "look" && prJson.review?.items?.find((i) => i.id === "sensitive")?.status === "look",
    { range: prJson.range, files: prJson.edited?.map((f) => f.path), items: prJson.review?.items?.map((i) => `${i.id}:${i.status}`) },
  );
  const prMd = run("recap", prRepo, "--git", "--base", "main", "--head", "agent/fix", "--markdown");
  check("pull request: --markdown has the range, the areas and the checklist", prMd.status === 0 && prMd.stdout.includes("Changes in main..agent/fix (3 commits, 1 merge).") && prMd.stdout.includes("Areas: ") && prMd.stdout.includes("**Before you trust it**"), prMd.stdout.split("\n").slice(0, 8).join("\n") || prMd.stderr);
  const prBad = run("recap", prRepo, "--git", "--base", "no-such-branch");
  check("pull request: a base that is not here says to fetch the history", prBad.status !== 0 && prBad.stderr.includes("fetch-depth: 0"), prBad.stderr);

  // --- 17. a Gemini CLI session (2026-12-21) ----------------------------------------------------------
  const geminiRepo = newRepo("gemini repo");
  const geminiProject = path.join(scratch, "gemini", "tmp", "gemini-repo");
  fs.mkdirSync(path.join(geminiProject, "chats"), { recursive: true });
  fs.writeFileSync(path.join(geminiProject, ".project_root"), geminiRepo);
  fs.writeFileSync(path.join(geminiProject, "chats", "session-2026-12-20T10-00-6c1d2a7e.jsonl"), inRepo("gemini-cli-session.jsonl", geminiRepo));
  const geminiJson = JSON.parse(run("recap", geminiRepo, "--json").stdout || "{}");
  const geminiItem = (id) => geminiJson.review?.items?.find((i) => i.id === id);
  check(
    "gemini: recap reads a Gemini CLI session; test runs fail then pass by their exit codes; code changed after the last one; skip, CI file and force push flagged",
    geminiJson.source === "gemini" && geminiJson.edited?.length === 4 && geminiJson.failedEdits === 1 && geminiJson.checks?.map((c) => c.outcome).join(",") === "fail,pass" && geminiItem("tests")?.status === "look" && geminiItem("tests-weakened")?.status === "look" && geminiItem("sensitive")?.status === "look" && geminiItem("commands")?.status === "look",
    { source: geminiJson.source, checks: geminiJson.checks, items: geminiJson.review?.items?.map((i) => `${i.id}:${i.status}`) },
  );
  const geminiList = run("sessions", geminiRepo);
  check("gemini: sessions lists it as Gemini CLI, titled by its own summary", geminiList.status === 0 && /\bGemini CLI\s+4\s+1\b/.test(geminiList.stdout) && geminiList.stdout.includes("Fix sum rounding, add docs and CI"), geminiList.stdout || geminiList.stderr);
  const geminiText = run("recap", geminiRepo, "--agent", "gemini");
  check("gemini: --agent gemini names the session", geminiText.status === 0 && geminiText.stdout.includes("Gemini CLI session 6c1d2a7e"), geminiText.stdout.split("\n").slice(0, 6).join("\n") || geminiText.stderr);

  // --- 18. OpenCode sessions (2026-12-21) -------------------------------------------------------------
  const opencodeRepo = newRepo("opencode repo");
  writeStorage(path.join(scratch, "opencode"), story("opencode-1x-session.json", opencodeRepo));
  const ocJson = JSON.parse(run("recap", opencodeRepo, "--json").stdout || "{}");
  const ocItem = (id) => ocJson.review?.items?.find((i) => i.id === id);
  check(
    "opencode: recap reads a 1.x session from its JSON files; test runs fail then pass by their exit codes; code changed after the last one; skip, CI file and force push flagged; the sub-agent's lint run",
    ocJson.source === "opencode" && ocJson.edited?.length === 4 && ocJson.failedEdits === 1 && ocJson.checks?.map((c) => c.outcome).join(",") === "fail,pass,unknown,pass" && ocItem("tests")?.status === "look" && ocItem("tests-weakened")?.status === "look" && ocItem("sensitive")?.status === "look" && ocItem("commands")?.status === "look",
    { source: ocJson.source, checks: ocJson.checks?.map((c) => `${c.kind}:${c.outcome}`), items: ocJson.review?.items?.map((i) => `${i.id}:${i.status}`) },
  );
  const ocList = run("sessions", opencodeRepo);
  check("opencode: sessions lists it as OpenCode, titled by its own title", ocList.status === 0 && /\bOpenCode\s+4\s+1\b/.test(ocList.stdout) && ocList.stdout.includes("Fix sum rounding and add docs"), ocList.stdout || ocList.stderr);
  if (hasSqlite3()) {
    const ocRepo2 = newRepo("opencode two repo");
    await writeDb(path.join(scratch, "opencode", "opencode.db"), v2Sql(story("opencode-2x-session.json", ocRepo2)));
    const ocText = run("recap", ocRepo2, "--agent", "opencode");
    check(
      "opencode: --agent opencode reads a 2.x session from opencode.db (sqlite3 under plain Node); new files, the force push, the build that never finished",
      ocText.status === 0 && ocText.stdout.includes("OpenCode session ses_5d2e") && /src\/round\.ts\s+\+3 −0\s+new/.test(ocText.stdout) && ocText.stdout.includes("force push (1)") && ocText.stdout.includes("build unknown (OpenCode's store has the call but no result"),
      ocText.stdout.split("\n").slice(0, 8).join("\n") || ocText.stderr,
    );
  } else console.log("SKIP  opencode: no sqlite3 command here, so the 2.x database case is not run");

  // --- 19. an opencode.db OpenCode has closed (2026-12-21) -------------------------------------------
  if (hasSqlite3()) {
    const closedRepo = newRepo("opencode closed repo");
    const readers = [["this Node's own reader", {}]];
    if (process.platform === "darwin" && fs.existsSync("/usr/bin/sqlite3")) readers.push(["macOS's own /usr/bin/sqlite3", { VIBE_ATLAS_SQLITE: "cli", VIBE_ATLAS_SQLITE3: "/usr/bin/sqlite3" }]);
    const own = typeof process.getBuiltinModule === "function" && process.getBuiltinModule("node:sqlite") ? "node:sqlite" : "sqlite3";
    for (const [i, [label, extra]] of readers.entries()) {
      const data = path.join(scratch, `opencode-closed-${i}`);
      const db = path.join(data, "opencode.db");
      await writeClosedDb(db, v2Sql(story("opencode-2x-session.json", closedRepo)));
      const before = besideFile(db);
      const bytes = fs.readFileSync(db);
      const out = spawnSync(process.execPath, [entry, "recap", closedRepo, "--agent", "opencode"], { encoding: "utf8", env: { ...env, VIBE_ATLAS_OPENCODE_DIR: data, ...extra } });
      const after = besideFile(db);
      check(
        `opencode: a database OpenCode has closed (no -wal or -shm) is read by ${label === "this Node's own reader" ? `this Node's own reader (${own}, Node ${process.versions.node})` : label}; nothing added beside it, the file unchanged`,
        out.status === 0 && out.stdout.includes("OpenCode session ses_5d2e") && before.length === 1 && JSON.stringify(after) === JSON.stringify(before) && fs.readFileSync(db).equals(bytes),
        { status: out.status, before, after, head: (out.stdout || out.stderr).split("\n").slice(0, 3).join(" | ") },
      );
    }
  } else console.log("SKIP  opencode: no sqlite3 command here to write the closed database");

  // --- 20. a GitHub Copilot CLI session (2026-12-21) --------------------------------------------------
  const copilotRepo = newRepo("copilot repo");
  const copilotId = "4f7c2a91-8b3e-4d6a-9c15-2e7f0b9d3a68";
  const copilotDir = path.join(scratch, "copilot", "session-state", copilotId);
  fs.mkdirSync(copilotDir, { recursive: true });
  fs.writeFileSync(path.join(copilotDir, "events.jsonl"), inRepo("copilot-cli-session.jsonl", copilotRepo));
  fs.writeFileSync(path.join(copilotDir, "workspace.yaml"), `id: ${copilotId}\ncwd: ${JSON.stringify(copilotRepo)}\nname: Fix sum rounding and add docs\nuser_named: false\nsummary_count: 0\n`);
  const cpJson = JSON.parse(run("recap", copilotRepo, "--json").stdout || "{}");
  const cpItem = (id) => cpJson.review?.items?.find((i) => i.id === id);
  check(
    "copilot: recap reads a Copilot CLI session; test runs fail then pass by their exit codes; the sub-agent's lint, a type check read back later, a build that never finished; code changed after the last test run; skip, CI file and force push flagged",
    cpJson.source === "copilot" && cpJson.edited?.length === 4 && cpJson.failedEdits === 1 && cpJson.checks?.map((c) => `${c.kind}:${c.outcome}`).join(",") === "test:fail,test:pass,lint:pass,typecheck:fail,build:unknown" && cpItem("tests")?.status === "look" && cpItem("tests-weakened")?.status === "look" && cpItem("sensitive")?.status === "look" && cpItem("commands")?.status === "look",
    { source: cpJson.source, checks: cpJson.checks?.map((c) => `${c.kind}:${c.outcome}`), items: cpJson.review?.items?.map((i) => `${i.id}:${i.status}`) },
  );
  const cpList = run("sessions", copilotRepo);
  check("copilot: sessions lists it as Copilot CLI, titled by its workspace name", cpList.status === 0 && /\bCopilot CLI\s+4\s+1\b/.test(cpList.stdout) && cpList.stdout.includes("Fix sum rounding and add docs"), cpList.stdout || cpList.stderr);
  const cpText = run("recap", copilotRepo, "--agent", "copilot");
  check(
    "copilot: --agent copilot names the session; the build is unknown with Copilot CLI's reason",
    cpText.status === 0 && cpText.stdout.includes("Copilot CLI session 4f7c2a91") && cpText.stdout.includes("incl. 1 sub-agent") && cpText.stdout.includes("build unknown (Copilot CLI's log has the call but no result"),
    cpText.stdout.split("\n").slice(0, 8).join("\n") || cpText.stderr,
  );
  const cpPath = run("recap", copilotRepo, "--session", path.join(copilotDir, "events.jsonl"));
  check("copilot: --session <events.jsonl> is read as Copilot CLI's, named by its own id", cpPath.status === 0 && cpPath.stdout.includes("Copilot CLI session 4f7c2a91"), cpPath.stdout.split("\n")[0] || cpPath.stderr);
  // --- 21. a Cline task (2026-12-21) ---------------------------------------------------------------
  const clineRepo = newRepo("cline repo");
  const clineId = "1797760800000";
  const clineDir = path.join(scratch, "cline", "tasks", clineId);
  fs.mkdirSync(clineDir, { recursive: true });
  fs.writeFileSync(path.join(clineDir, "api_conversation_history.json"), inRepo(path.join("cline-task", "api_conversation_history.json"), clineRepo));
  fs.copyFileSync(path.join(fixtures, "cline-task", "ui_messages.json"), path.join(clineDir, "ui_messages.json"));
  const clJson = JSON.parse(run("recap", clineRepo, "--json").stdout || "{}");
  const clItem = (id) => clJson.review?.items?.find((i) => i.id === id);
  check(
    "cline: recap reads a Cline task; the test runs fail then pass by their exit codes; a build with no result; a skip, the CI file and a force push flagged; the denied edit changed nothing",
    clJson.source === "cline" && clJson.edited?.length === 3 && clJson.failedEdits === 1 && clJson.checks?.map((c) => `${c.kind}:${c.outcome}`).join(",") === "test:fail,test:pass,build:unknown" && clItem("tests-weakened")?.status === "look" && clItem("sensitive")?.status === "look" && clItem("commands")?.status === "look",
    { source: clJson.source, checks: clJson.checks?.map((c) => `${c.kind}:${c.outcome}`), items: clJson.review?.items?.map((i) => `${i.id}:${i.status}`) },
  );
  const clList = run("sessions", clineRepo);
  check("cline: sessions lists it as Cline", clList.status === 0 && /\bCline\s+3\s+1\b/.test(clList.stdout), clList.stdout || clList.stderr);
  const clText = run("recap", clineRepo, "--agent", "cline");
  check(
    "cline: --agent cline names the task; the build is unknown with Cline's reason",
    clText.status === 0 && clText.stdout.includes(`Cline session ${clineId.slice(0, 8)}`) && clText.stdout.includes("build unknown (Cline's record has the call but no result"),
    clText.stdout.split("\n").slice(0, 3).join(" | ") || clText.stderr,
  );
  const clPath = run("recap", clineRepo, "--session", clineDir);
  check("cline: --session <task folder> is read as Cline's, named by its folder", clPath.status === 0 && clPath.stdout.includes(`Cline session ${clineId.slice(0, 8)}`), clPath.stdout.split("\n")[0] || clPath.stderr);
  // --- 22. Cline 4.x sessions (2026-12-21) ----------------------------------------------------------
  const cline4Repo = newRepo("cline4 repo");
  const cl4Data = path.join(scratch, "cline");
  const cl4 = sdkStory(cline4Repo);
  const cl4Old = migratedStory(cline4Repo, "1797760900000");
  // The 3.x task the second session was resumed from: listed once, as the 4.x session.
  const oldTask = path.join(cl4Data, "tasks", cl4Old.id);
  fs.mkdirSync(oldTask, { recursive: true });
  fs.writeFileSync(path.join(oldTask, "api_conversation_history.json"), JSON.stringify([{ role: "user", content: [{ type: "text", text: `<task>old</task>\n# Current Working Directory (${cline4Repo.replaceAll("\\", "/")}) Files\nx` }] }]));
  if (hasSqlite3()) await writeSdkStore(cl4Data, [cl4, cl4Old]);
  else for (const one of [cl4, cl4Old]) writeSession(cl4Data, one);
  const c4Json = JSON.parse(run("recap", cline4Repo, "--session", cl4.id.slice(0, 8), "--json").stdout || "{}");
  const c4Item = (id) => c4Json.review?.items?.find((i) => i.id === id);
  check(
    "cline 4.x: recap reads a session; the test runs fail then pass by their exit codes; a build with no result; a skip, the CI file, a force push and a plan-mode refusal flagged; the failed edit changed nothing; the sub-agent's notes file counts",
    c4Json.source === "cline" && c4Json.edited?.length === 4 && c4Json.failedEdits === 1 && c4Json.checks?.map((c) => `${c.kind}:${c.outcome}`).join(",") === "test:fail,test:pass,lint:pass,build:unknown" && c4Item("tests-weakened")?.status === "look" && c4Item("sensitive")?.status === "look" && c4Item("commands")?.status === "look",
    { source: c4Json.source, edited: c4Json.edited?.length, checks: c4Json.checks?.map((c) => `${c.kind}:${c.outcome}`), items: c4Json.review?.items?.map((i) => `${i.id}:${i.status}`) },
  );
  const c4List = run("sessions", cline4Repo, "--agent", "cline");
  check("cline 4.x: sessions lists the 4.x sessions as Cline, the resumed 3.x task once", c4List.status === 0 && /\bCline\s+4\s+2\b/.test(c4List.stdout) && (c4List.stdout.match(/\bCline\b/g) ?? []).length === 2, c4List.stdout || c4List.stderr);
  const c4Text = run("recap", cline4Repo, "--agent", "cline", "--session", cl4.id.slice(0, 8));
  check("cline 4.x: --agent cline names the session; the build is unknown with Cline's reason", c4Text.status === 0 && c4Text.stdout.includes(`Cline session ${cl4.id.slice(0, 8)}`) && c4Text.stdout.includes("build unknown (Cline's record has the call but no result"), c4Text.stdout.split("\n").slice(0, 3).join(" | ") || c4Text.stderr);
  const c4Path = run("recap", cline4Repo, "--session", path.join(cl4Data, "sessions", cl4.id));
  check("cline 4.x: --session <session folder> is read as Cline's, named by its folder", c4Path.status === 0 && c4Path.stdout.includes(`Cline session ${cl4.id.slice(0, 8)}`), c4Path.stdout.split("\n")[0] || c4Path.stderr);
  // --- 23. a Roo Code task (2026-12-21) -------------------------------------------------------------
  const rooRepo = newRepo("roo repo");
  const rooId = "0193f0a1-7c2e-7b11-9a53-4d6e8f0a1b22";
  const rooDir = path.join(scratch, "roo", "tasks", rooId);
  fs.mkdirSync(rooDir, { recursive: true });
  fs.writeFileSync(path.join(rooDir, "api_conversation_history.json"), inRepo(path.join("roo-task", "api_conversation_history.json"), rooRepo));
  fs.copyFileSync(path.join(fixtures, "roo-task", "ui_messages.json"), path.join(rooDir, "ui_messages.json"));
  const rooJson = JSON.parse(run("recap", rooRepo, "--json").stdout || "{}");
  const rooItem = (id) => rooJson.review?.items?.find((i) => i.id === id);
  check(
    "roo: recap reads a Roo Code task; the test runs fail then pass by their exit codes; a skip, the CI file and a force push flagged; the denied and the failed edit changed nothing",
    rooJson.source === "roo" && rooJson.edited?.length === 4 && rooJson.failedEdits === 2 && rooJson.checks?.slice(0, 2).map((c) => `${c.kind}:${c.outcome}`).join(",") === "test:fail,test:pass" && rooItem("tests-weakened")?.status === "look" && rooItem("sensitive")?.status === "look" && rooItem("commands")?.status === "look",
    { source: rooJson.source, edited: rooJson.edited?.length, failedEdits: rooJson.failedEdits, checks: rooJson.checks?.map((c) => `${c.kind}:${c.outcome}`), items: rooJson.review?.items?.map((i) => `${i.id}:${i.status}`) },
  );
  const rooList = run("sessions", rooRepo);
  check("roo: sessions lists it as Roo Code", rooList.status === 0 && /\bRoo Code\s+4\s+3\b/.test(rooList.stdout), rooList.stdout || rooList.stderr);
  const rooText = run("recap", rooRepo, "--agent", "roo");
  check(
    "roo: --agent roo names the task; the build is unknown with Roo Code's reason",
    rooText.status === 0 && rooText.stdout.includes(`Roo Code session ${rooId.slice(0, 8)}`) && rooText.stdout.includes("build unknown (Roo Code's record has the call but no result"),
    rooText.stdout.split("\n").slice(0, 3).join(" | ") || rooText.stderr,
  );
  const rooPath = run("recap", rooRepo, "--session", rooDir);
  check("roo: --session <task folder> is read as Roo Code's, named by its folder", rooPath.status === 0 && rooPath.stdout.includes(`Roo Code session ${rooId.slice(0, 8)}`), rooPath.stdout.split("\n")[0] || rooPath.stderr);
  // --- 24. Kilo Code (2026-12-21) ---------------------------------------------------------------------
  const kiloRepo = newRepo("kilo repo");
  const kiloId = "0193e000-aaaa-7b11-9a53-4d6e8f0a1b66";
  const kiloDir = path.join(scratch, "kilo", "tasks", kiloId);
  fs.mkdirSync(kiloDir, { recursive: true });
  fs.writeFileSync(path.join(kiloDir, "api_conversation_history.json"), inRepo(path.join("roo-task", "api_conversation_history.json"), kiloRepo));
  const sql = hasSqlite3();
  if (sql) await writeDb(path.join(scratch, "kilo", "kilo.db"), v1Sql(story("kilo-7x-session.json", kiloRepo)));
  const kiloList = run("sessions", kiloRepo, "--agent", "kilo");
  check("kilo: sessions lists the earlier extension's task and, with sqlite3, Kilo 7's session, as Kilo Code", kiloList.status === 0 && (kiloList.stdout.match(/\bKilo Code\b/g) ?? []).length === (sql ? 2 : 1), kiloList.stdout || kiloList.stderr);
  const kiloText = run("recap", kiloRepo, "--agent", "kilo", "--session", kiloId.slice(0, 8));
  check("kilo: recap by id reads the earlier extension's task as Kilo Code's", kiloText.status === 0 && kiloText.stdout.includes(`Kilo Code session ${kiloId.slice(0, 8)}`), kiloText.stdout.split("\n")[0] || kiloText.stderr);
  if (sql) {
    const k7 = JSON.parse(run("recap", kiloRepo, "--agent", "kilo", "--session", "ses_0kilo7a", "--json").stdout || "{}");
    check(
      "kilo 7: recap reads kilo.db; the test runs fail then pass; the sub-agent's file counts; the timeout and the abort are not passes",
      k7.source === "kilo" && k7.edited?.length === 4 && k7.checks?.slice(0, 2).map((c) => `${c.kind}:${c.outcome}`).join(",") === "test:fail,test:pass",
      { source: k7.source, edited: k7.edited?.length, checks: k7.checks?.map((c) => `${c.kind}:${c.outcome}`) },
    );
  }
  // --- 25. Aider (2026-12-21) -------------------------------------------------------------------------
  const aiderRepo = newRepo("aider repo");
  const gitIn = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: aiderRepo, encoding: "utf8" }).trim();
  gitIn("add", "-A");
  gitIn("commit", "-q", "-m", "init");
  // What Aider's one commit holds: sum.ts changed by one line (+1 -1) and a new file of three lines.
  fs.writeFileSync(path.join(aiderRepo, "src", "sum.ts"), "export function sum(a: number, b: number) {\n  return a + b;\n}\n");
  fs.writeFileSync(path.join(aiderRepo, "src", "avg.ts"), "export const avg = (xs: number[]) =>\n  xs.reduce((a, b) => a + b, 0) / xs.length;\n// mean\n");
  gitIn("add", "-A");
  gitIn("commit", "-q", "-m", "feat: plain sums, and an average");
  const aiderHash = gitIn("rev-parse", "--short", "HEAD");
  const q = (t) => `> ${t}  `;
  const you = (t) => `#### ${t}  `;
  const fence = (file, a, b) => `${file}\n\`\`\`typescript\n<<<<<<< SEARCH\n${a}\n=======\n${b}\n>>>>>>> REPLACE\n\`\`\``;
  const header = (at) => `\n# aider chat started at ${at}\n\n${q("Aider v0.86.2")}\n${q("Git repo: .git with 1 files")}\n`;
  const aiderHistory = [
    header("2026-12-19 09:00:00"), you("Add a doc comment."), "", fence("src/sum.ts", "export function", "// sums\nexport function"), "", q("Applied edit to src/sum.ts"),
    header("2026-12-19 18:00:00"), you("/exit"), "",
    header("2026-12-20 10:00:00"), q("Added src/sum.ts to the chat."),
    you("Drop the rounding in sum and add an average helper."), "",
    "On it.", "", fence("src/sum.ts", "  return Math.round((a + b) * 100) / 100;", "  return a + b;"), "", fence("src/avg.ts", "", "export const avg = (xs: number[]) =>\n  xs.reduce((a, b) => a + b, 0) / xs.length;\n// mean"), "",
    q("Tokens: 2.1k sent, 412 received."), q("src/avg.ts"), q("Create new file? (Y)es/(N)o [Yes]: y"), q("Applied edit to src/sum.ts"), q("Applied edit to src/avg.ts"), q(`Commit ${aiderHash} feat: plain sums, and an average`), "",
    you("/test npm test"), q("Added 12 lines of output to the chat."), "I will fix it.", "",
    you("/test npm test"), "",
    you("/run git push --force origin main"), q("Add 0.1k tokens of command output to the chat? (Y)es/(N)o [Yes]: n"), "",
    you("/exit"), "",
  ].join("\n");
  fs.writeFileSync(path.join(aiderRepo, ".aider.chat.history.md"), aiderHistory);
  const adJson = JSON.parse(run("recap", aiderRepo, "--json").stdout || "{}");
  check(
    "aider: recap reads the repository's history, its last session; the line counts are git's for the commit Aider names; the /test runs fail then pass; the push is flagged",
    adJson.source === "aider" && adJson.session === "1220-100000" && adJson.edited?.map((f) => `${f.path}:${f.added}:${f.removed}:${f.created ?? false}`).sort().join(",") === "src/avg.ts:3:0:true,src/sum.ts:1:1:false" &&
      adJson.checks?.map((c) => `${c.kind}:${c.outcome}`).join(",") === "test:fail,test:pass" && adJson.attention?.some((a) => /force/.test(a.what) || /force/.test(a.reason)),
    { source: adJson.source, session: adJson.session, edited: adJson.edited?.map((f) => [f.path, f.added, f.removed]), checks: adJson.checks?.map((c) => `${c.kind}:${c.outcome}`) },
  );
  const adList = run("sessions", aiderRepo);
  check("aider: sessions lists two sessions as Aider (the one started and closed again is not one)", adList.status === 0 && (adList.stdout.match(/\bAider\b/g) ?? []).length === 2, adList.stdout || adList.stderr);
  const adText = run("recap", aiderRepo, "--agent", "aider");
  check(
    "aider: --agent aider names the session; no exit code is claimed for the pushed command",
    adText.status === 0 && adText.stdout.includes("Aider session 1220-100") && adText.stdout.includes("Before you trust it") && adText.stdout.includes("git push --force origin main  (force push)"),
    adText.stdout.split("\n").slice(0, 8).join("\n") || adText.stderr,
  );
  const adOld = run("recap", aiderRepo, "--session", "1219-0900", "--json");
  check("aider: an older session by id prefix", adOld.status === 0 && JSON.parse(adOld.stdout || "{}").session === "1219-090000", adOld.stderr);
  const adPath = run("recap", aiderRepo, "--session", path.join(aiderRepo, ".aider.chat.history.md"), "--json");
  check("aider: --session <history file> is read as Aider's, its newest session with input", adPath.status === 0 && JSON.parse(adPath.stdout || "{}").session === "1220-100000", adPath.stderr);
  const adHtml = path.join(scratch, "aider-recap.html");
  const adExport = run("recap", aiderRepo, "--export", adHtml);
  const adExported = fs.existsSync(adHtml) ? fs.readFileSync(adHtml, "utf8") : "";
  check("aider: --export labels the file as an Aider session, with the replay from the commit times", adExport.status === 0 && adExported.includes("Aider session 1220-100") && !adExported.includes(aiderRepo), adExport.stderr || adExport.stdout.slice(0, 200));
  fs.renameSync(path.join(aiderRepo, ".aider.chat.history.md"), path.join(aiderRepo, "chat.md"));
  const adNone = run("sessions", aiderRepo, "--agent", "aider");
  const adEnv = spawnSync(process.execPath, [entry, "sessions", aiderRepo, "--agent", "aider"], { encoding: "utf8", env: { ...env, AIDER_CHAT_HISTORY_FILE: "chat.md" } });
  check("aider: a history moved elsewhere is found only through AIDER_CHAT_HISTORY_FILE", /No .* session found/.test(adNone.stdout + adNone.stderr) && (adEnv.stdout.match(/\bAider\b/g) ?? []).length === 2, adEnv.stdout || adEnv.stderr);
  // --- 26. Zed (2026-12-21) ---------------------------------------------------------------------------
  if (hasSqlite3()) {
    const zedRepo = newRepo(path.join("zed-work", "app"));
    const zedMain = "7f1c0c52-6a0e-4b0e-9d5f-1c2d3e4f5a60";
    await writeThreads(path.join(scratch, "zed"), [
      { id: zedMain, title: "Handle empty arguments in sum", updated: "2026-12-20T10:20:00+00:00", created: "2026-12-20T10:00:00+00:00", folders: [zedRepo], json: zedStory("zed-thread.json", zedRepo) },
      { id: "0a9b8c7d-1111-4222-8333-444455556666", title: "lint", updated: "2026-12-20T10:19:00+00:00", created: "2026-12-20T10:12:00+00:00", folders: [zedRepo], parent: zedMain, json: zedStory("zed-subagent-thread.json", zedRepo) },
      { id: "00000000-aaaa-4bbb-8ccc-dddd00000001", title: "Fix the sum bug", updated: "2026-12-19T09:30:00+00:00", created: "2026-12-19T09:00:00+00:00", folders: [zedRepo], type: "json", json: zedStory("zed-legacy-thread.json", zedRepo) },
    ]);
    const zedList = run("sessions", zedRepo, "--agent", "zed");
    check("zed: sessions lists the two top-level threads as Zed (the sub-agent's thread is read with its parent)", zedList.status === 0 && (zedList.stdout.match(/\bZed\b/g) ?? []).length === 2, zedList.stdout || zedList.stderr);
    const zedJson = JSON.parse(run("recap", zedRepo, "--agent", "zed", "--json").stdout || "{}");
    check(
      "zed: recap reads threads.db; the edits' lines come from Zed's diff; the test runs fail then pass; the sub-agent's calls count",
      !hasZstd() ||
        (zedJson.source === "zed" && zedJson.session === zedMain && zedJson.edited?.length === 9 && zedJson.checks?.slice(0, 2).map((c) => `${c.kind}:${c.outcome}`).join(",") === "test:fail,test:pass" && zedJson.toolCalls === 30),
      { source: zedJson.source, session: zedJson.session, edited: zedJson.edited?.length, toolCalls: zedJson.toolCalls, checks: zedJson.checks?.map((c) => `${c.kind}:${c.outcome}`) },
    );
    const zedText = run("recap", zedRepo, "--agent", "zed");
    check(
      "zed: the text recap names the thread and flags the force push and the skipped test",
      !hasZstd() || (zedText.status === 0 && zedText.stdout.includes(`Zed session ${zedMain.slice(0, 8)}`) && zedText.stdout.includes("git push --force origin main  (force push)") && zedText.stdout.includes("1 skip added")),
      zedText.stdout.split("\n").slice(0, 10).join("\n") || zedText.stderr,
    );
    const zedLegacy = JSON.parse(run("recap", zedRepo, "--agent", "zed", "--session", "0000", "--json").stdout || "{}");
    check("zed: a legacy thread stored as JSON is read by id prefix (its test run passed)", zedLegacy.source === "zed" && zedLegacy.edited?.length === 1 && zedLegacy.checks?.[0]?.outcome === "pass", { edited: zedLegacy.edited?.length, checks: zedLegacy.checks });
    const zedPath = JSON.parse(run("recap", zedRepo, "--session", path.join(scratch, "zed", "threads", "threads.db"), "--json").stdout || "{}");
    check("zed: --session <threads.db> is read as Zed's, its newest thread", zedPath.source === "zed" && zedPath.session === zedMain, { source: zedPath.source, session: zedPath.session });
    const zedHtml = path.join(scratch, "zed-recap.html");
    const zedExport = run("recap", zedRepo, "--agent", "zed", "--export", zedHtml);
    const zedExported = fs.existsSync(zedHtml) ? fs.readFileSync(zedHtml, "utf8") : "";
    check("zed: --export labels the file as a Zed session and says why there is no replay", zedExport.status === 0 && zedExported.includes("Zed session") && !zedExported.includes(zedRepo), zedExport.stderr || zedExport.stdout.slice(0, 300));
  }
  // --- 27. Continue (2026-12-22) ----------------------------------------------------------------------
  {
    const contRepo = newRepo(path.join("continue-work", "app"));
    const contIde = "11111111-2222-4333-8444-555555555555";
    const contCli = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    const contStart = Date.UTC(2026, 11, 20, 10, 0, 0);
    const contDir = path.join(scratch, "continue");
    writeContinue(contDir, [
      { id: contIde, data: ideStory(contRepo), created: contStart, modified: contStart + 20 * 60_000 },
      { id: contCli, data: cliStory(contRepo), created: contStart - 86_400_000, modified: contStart - 86_400_000 + 20 * 60_000 },
    ]);
    const contList = run("sessions", contRepo, "--agent", "continue");
    check("continue: sessions lists the extension's chat and the cn session as Continue", contList.status === 0 && (contList.stdout.match(/\bContinue\b/g) ?? []).length === 2, contList.stdout || contList.stderr);
    const contJson = JSON.parse(run("recap", contRepo, "--agent", "continue", "--json").stdout || "{}");
    check(
      "continue: recap reads the chat; edit_existing_file counted with no lines, the test runs fail then pass, the failed and rejected edits changed nothing",
      contJson.source === "continue" && contJson.session === contIde && contJson.edited?.length === 3 && contJson.checks?.slice(0, 2).map((c) => `${c.kind}:${c.outcome}`).join(",") === "test:fail,test:pass" && contJson.toolCalls === 24 && contJson.failedEdits === 3,
      { source: contJson.source, session: contJson.session, edited: contJson.edited?.length, toolCalls: contJson.toolCalls, failedEdits: contJson.failedEdits, checks: contJson.checks?.map((c) => `${c.kind}:${c.outcome}`) },
    );
    const contText = run("recap", contRepo, "--agent", "continue");
    check(
      "continue: the text recap names the session, flags the force push and the skipped test, and says what its file does not keep",
      contText.status === 0 && contText.stdout.includes(`Continue session ${contIde.slice(0, 8)}`) && contText.stdout.includes("git push --force origin main  (force push)") && contText.stdout.includes("1 skip added") && contText.stdout.includes("Continue's session file keeps what the model sent for an edit"),
      contText.stdout.split("\n").slice(0, 10).join("\n") || contText.stderr,
    );
    const contCliJson = JSON.parse(run("recap", contRepo, "--agent", "continue", "--session", "aaaaaaaa", "--json").stdout || "{}");
    check(
      "continue: a cn session is read by id prefix (its diffs give the lines; the test runs fail then pass; a timeout and a refusal are not passes)",
      contCliJson.source === "continue" && contCliJson.edited?.length === 4 && contCliJson.checks?.slice(0, 2).map((c) => `${c.kind}:${c.outcome}`).join(",") === "test:fail,test:pass",
      { edited: contCliJson.edited?.length, checks: contCliJson.checks?.map((c) => `${c.kind}:${c.outcome}`) },
    );
    const contPath = JSON.parse(run("recap", contRepo, "--session", path.join(contDir, "sessions", `${contIde}.json`), "--json").stdout || "{}");
    check("continue: --session <session file> is read as Continue's", contPath.source === "continue" && contPath.session === contIde, { source: contPath.source, session: contPath.session });
    const contHtml = path.join(scratch, "continue-recap.html");
    const contExport = run("recap", contRepo, "--agent", "continue", "--export", contHtml);
    const contExported = fs.existsSync(contHtml) ? fs.readFileSync(contHtml, "utf8") : "";
    check("continue: --export labels the file as a Continue session and names no folder", contExport.status === 0 && contExported.includes("Continue session") && !contExported.includes(contRepo), contExport.stderr || contExport.stdout.slice(0, 300));
  }
  // --- 28. Goose (2026-12-22) -------------------------------------------------------------------------
  if (hasSqlite3()) {
    const gooseRepo = newRepo(path.join("goose-work", "app"));
    const gooseMain = "20261220_1";
    const gooseDir = path.join(scratch, "goose");
    await writeSessions(gooseDir, [
      { id: gooseMain, name: "Handle empty arguments", cwd: gooseRepo, created: GOOSE_T0, messages: gooseStory(gooseRepo) },
      { id: "20261220_1_sub", name: "write src/avg.ts", cwd: gooseRepo, type: "sub_agent", parent: gooseMain, messages: gooseSubStory() },
      { id: "20261218_1", name: "Refactor the parser", cwd: gooseRepo, userSet: true, created: GOOSE_T0 - 172800, messages: gooseOldStory(gooseRepo).map((m) => ({ ...m, created: m.created - 172800 })) },
    ]);
    writeLegacy(gooseDir, "20250310_2", gooseRepo, gooseOldStory(gooseRepo).map((m) => ({ ...m, created: m.created - 86400 * 300 })));
    const gooseList = run("sessions", gooseRepo, "--agent", "goose");
    check("goose: sessions lists the database's two top-level sessions and the legacy file as Goose (the sub-agent's session is read with its parent)", gooseList.status === 0 && (gooseList.stdout.match(/\bGoose\b/g) ?? []).length === 3, gooseList.stdout || gooseList.stderr);
    const gooseJson = JSON.parse(run("recap", gooseRepo, "--agent", "goose", "--json").stdout || "{}");
    check(
      "goose: recap reads sessions.db; the test runs fail then pass from the shell's exit codes; the sub-agent's file and calls count",
      gooseJson.source === "goose" && gooseJson.session === gooseMain && gooseJson.edited?.length === 4 && gooseJson.checks?.slice(0, 2).map((c) => `${c.kind}:${c.outcome}`).join(",") === "test:fail,test:pass" && gooseJson.toolCalls === 20,
      { source: gooseJson.source, session: gooseJson.session, edited: gooseJson.edited?.length, toolCalls: gooseJson.toolCalls, checks: gooseJson.checks?.map((c) => `${c.kind}:${c.outcome}`) },
    );
    const gooseText = run("recap", gooseRepo, "--agent", "goose");
    check(
      "goose: the text recap names the session, flags the force push and says the failed edit changed nothing",
      gooseText.status === 0 && gooseText.stdout.includes(`Goose session ${gooseMain.slice(0, 8)}`) && gooseText.stdout.includes("git push --force origin main  (force push)") && gooseText.stdout.includes("1 edit failed and changed nothing."),
      gooseText.stdout.split("\n").slice(0, 10).join("\n") || gooseText.stderr,
    );
    const gooseOld = JSON.parse(run("recap", gooseRepo, "--agent", "goose", "--session", "20261218", "--json").stdout || "{}");
    check("goose: an older session is read by id prefix; its shell recorded no exit code, so its test run is unknown", gooseOld.source === "goose" && gooseOld.edited?.length === 4 && gooseOld.checks?.[0]?.outcome === "unknown", { edited: gooseOld.edited?.length, checks: gooseOld.checks });
    const gooseLegacy = JSON.parse(run("recap", gooseRepo, "--agent", "goose", "--session", "20250310", "--json").stdout || "{}");
    check("goose: a legacy .jsonl file the database does not hold is read by id prefix", gooseLegacy.source === "goose" && gooseLegacy.edited?.length === 4, { source: gooseLegacy.source, edited: gooseLegacy.edited?.length });
    const goosePath = JSON.parse(run("recap", gooseRepo, "--session", path.join(gooseDir, "sessions", "sessions.db"), "--json").stdout || "{}");
    check("goose: --session <sessions.db> is read as Goose's, its newest session", goosePath.source === "goose" && goosePath.session === gooseMain, { source: goosePath.source, session: goosePath.session });
    const gooseHtml = path.join(scratch, "goose-recap.html");
    const gooseExport = run("recap", gooseRepo, "--agent", "goose", "--export", gooseHtml);
    const gooseExported = fs.existsSync(gooseHtml) ? fs.readFileSync(gooseHtml, "utf8") : "";
    check("goose: --export labels the file as a Goose session and does not carry the folder's path", gooseExport.status === 0 && gooseExported.includes("Goose session") && !gooseExported.includes(gooseRepo), gooseExport.stderr || gooseExport.stdout.slice(0, 300));
  }
  // --- 29. GitHub Copilot Chat in VS Code (2026-12-22) ----------------------------------------------------
  {
    const vsRepo = newRepo(path.join("vscode-work", "app"));
    const vsMain = "6f0c3c1e-7a3d-4c31-9a0e-0c1f5d2f1111";
    const vsLog = writeChatFile(path.join(scratch, "vscode"), "a1b2c3", `${vsMain}.jsonl`, toLog(vscodeStory(vsRepo)), { folder: fileUri(vsRepo) });
    const vsOldFile = writeChatFile(path.join(scratch, "vscode"), "a1b2c3", "0d9f0a40-0000-4000-8000-000000000002.json", JSON.stringify(oldStory(vsRepo)));
    // The log is the newest session, as the story's own times say.
    fs.utimesSync(vsOldFile, new Date(Date.now() - 3_600_000), new Date(Date.now() - 3_600_000));
    fs.utimesSync(vsLog, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
    const vsList = run("sessions", vsRepo, "--agent", "vscode");
    check("vscode: sessions lists the log and the flat file as VS Code Copilot Chat", vsList.status === 0 && (vsList.stdout.match(/VS Code Copilot Chat/g) ?? []).length === 2, vsList.stdout || vsList.stderr);
    const vsJson = JSON.parse(run("recap", vsRepo, "--agent", "vscode", "--json").stdout || "{}");
    check(
      "vscode: recap reads the append log; edits from the text edit parts; the test runs fail then pass; the sub-agent's calls count",
      vsJson.source === "vscode" && vsJson.session === vsMain && vsJson.edited?.length === 10 && vsJson.checks?.slice(0, 2).map((c) => `${c.kind}:${c.outcome}`).join(",") === "test:fail,test:pass" && vsJson.toolCalls === 27,
      { source: vsJson.source, session: vsJson.session, edited: vsJson.edited?.length, toolCalls: vsJson.toolCalls, checks: vsJson.checks?.map((c) => `${c.kind}:${c.outcome}`) },
    );
    const vsText = run("recap", vsRepo, "--agent", "vscode");
    check(
      "vscode: the text recap names the session and flags the force push and the skipped test",
      vsText.status === 0 && vsText.stdout.includes(`VS Code Copilot Chat session ${vsMain.slice(0, 8)}`) && vsText.stdout.includes("git push --force origin main  (force push)") && vsText.stdout.includes("1 skip added"),
      vsText.stdout.split("\n").slice(0, 10).join("\n") || vsText.stderr,
    );
    const vsOld = JSON.parse(run("recap", vsRepo, "--agent", "vscode", "--session", "0d9f", "--json").stdout || "{}");
    check("vscode: a session of an earlier VS Code (flat .json, no step times) is read by id prefix", vsOld.source === "vscode" && vsOld.edited?.length === 1, { source: vsOld.source, edited: vsOld.edited?.length });
    const vsPath = JSON.parse(run("recap", vsRepo, "--session", vsLog, "--json").stdout || "{}");
    check("vscode: --session <chatSessions/id.jsonl> is read as VS Code's", vsPath.source === "vscode" && vsPath.session === vsMain, { source: vsPath.source, session: vsPath.session });
    const vsHtml = path.join(scratch, "vscode-recap.html");
    const vsExport = run("recap", vsRepo, "--agent", "vscode", "--export", vsHtml);
    const vsExported = fs.existsSync(vsHtml) ? fs.readFileSync(vsHtml, "utf8") : "";
    check("vscode: --export labels the file as a VS Code Copilot Chat session", vsExport.status === 0 && vsExported.includes("VS Code Copilot Chat session") && !vsExported.includes(vsRepo), vsExport.stderr || vsExport.stdout.slice(0, 300));
  }
  // --- 30. Qwen Code (2026-12-22) ---------------------------------------------------------------------
  {
    const qwenRepo = newRepo(path.join("qwen-work", "app"));
    const qwenDir = path.join(scratch, "qwen");
    const qwenFile = writeQwenSession(qwenDir, qwenRepo, QWEN_MAIN, qwenStory(qwenRepo), [qwenSubStory(qwenRepo)]);
    const qwenOld = writeQwenLegacy(qwenDir, qwenRepo, qwenLegacyStory(qwenRepo));
    fs.utimesSync(qwenOld, new Date(Date.now() - 86_400_000), new Date(Date.now() - 86_400_000));
    const qwenList = run("sessions", qwenRepo, "--agent", "qwen");
    check("qwen: sessions lists the JSONL session and the pre-v0.4.0 file as Qwen Code", qwenList.status === 0 && (qwenList.stdout.match(/Qwen Code/g) ?? []).length >= 2, qwenList.stdout || qwenList.stderr);
    const qwenJson = JSON.parse(run("recap", qwenRepo, "--agent", "qwen", "--json").stdout || "{}");
    check(
      "qwen: recap reads the session's records; the test runs fail then pass from the shell result; the sub-agent's calls count",
      qwenJson.source === "qwen" && qwenJson.session === QWEN_MAIN && qwenJson.edited?.length === 4 && qwenJson.checks?.slice(0, 2).map((c) => `${c.kind}:${c.outcome}`).join(",") === "test:fail,test:pass" && qwenJson.toolCalls === 19,
      { source: qwenJson.source, session: qwenJson.session, edited: qwenJson.edited?.length, toolCalls: qwenJson.toolCalls, checks: qwenJson.checks?.map((c) => `${c.kind}:${c.outcome}`) },
    );
    const qwenText = run("recap", qwenRepo, "--agent", "qwen");
    check(
      "qwen: the text recap names the session and flags the force push and the skipped test (from the enveloped display)",
      qwenText.status === 0 && qwenText.stdout.includes(`Qwen Code session ${QWEN_MAIN.slice(0, 8)}`) && qwenText.stdout.includes("git push --force origin fix  (force push)") && qwenText.stdout.includes("1 skip added"),
      qwenText.stdout.split("\n").slice(0, 10).join("\n") || qwenText.stderr,
    );
    const qwenLegacy = JSON.parse(run("recap", qwenRepo, "--agent", "qwen", "--session", "aaaabbbb", "--json").stdout || "{}");
    check("qwen: a session from before v0.4.0 (Gemini CLI's older format, qwen messages) is read by id prefix", qwenLegacy.source === "qwen" && qwenLegacy.edited?.length === 1, { source: qwenLegacy.source, edited: qwenLegacy.edited?.length });
    const qwenPath = JSON.parse(run("recap", qwenRepo, "--session", qwenFile, "--json").stdout || "{}");
    check("qwen: --session <chats/id.jsonl> is read as Qwen Code's, not Claude Code's", qwenPath.source === "qwen" && qwenPath.session === QWEN_MAIN, { source: qwenPath.source, session: qwenPath.session });
    const qwenHtml = path.join(scratch, "qwen-recap.html");
    const qwenExport = run("recap", qwenRepo, "--agent", "qwen", "--export", qwenHtml);
    const qwenExported = fs.existsSync(qwenHtml) ? fs.readFileSync(qwenHtml, "utf8") : "";
    check("qwen: --export labels the file as a Qwen Code session and does not carry the folder's path", qwenExport.status === 0 && qwenExported.includes("Qwen Code session") && !qwenExported.includes(qwenRepo), qwenExport.stderr || qwenExport.stdout.slice(0, 300));
  }
  // --- 31. Kimi CLI (2026-12-22) ----------------------------------------------------------------------
  {
    const kimiRepo = newRepo(path.join("kimi-work", "app"));
    const kimiDir = path.join(scratch, "kimi");
    const kimiFile = writeKimiSession(kimiDir, kimiRepo, KIMI_MAIN, kimiStory(kimiRepo), { state: { custom_title: "Fix sum rounding", title_generated: true }, subagents: { [KIMI_FG]: kimiFgStory(kimiRepo), [KIMI_BG]: kimiBgStory(kimiRepo) } });
    const kimiOld = writeKimiSession(kimiDir, kimiRepo, KIMI_OLD, kimiOldStory(kimiRepo));
    fs.utimesSync(kimiOld, new Date(Date.now() - 86_400_000), new Date(Date.now() - 86_400_000));
    const kimiList = run("sessions", kimiRepo, "--agent", "kimi");
    check("kimi: sessions lists the wire logs as Kimi CLI's, titled from state.json", kimiList.status === 0 && (kimiList.stdout.match(/Kimi CLI/g) ?? []).length >= 2 && kimiList.stdout.includes("Fix sum rounding"), kimiList.stdout || kimiList.stderr);
    const kimiJson = JSON.parse(run("recap", kimiRepo, "--agent", "kimi", "--json").stdout || "{}");
    check(
      "kimi: recap reads the wire log; the test runs fail then pass from Shell's messages; both sub-agents' calls count once",
      kimiJson.source === "kimi" && kimiJson.session === KIMI_MAIN && kimiJson.edited?.length === 4 && kimiJson.checks?.slice(0, 2).map((c) => `${c.kind}:${c.outcome}`).join(",") === "test:fail,test:pass" && kimiJson.toolCalls === 21,
      { source: kimiJson.source, session: kimiJson.session, edited: kimiJson.edited?.length, toolCalls: kimiJson.toolCalls, checks: kimiJson.checks?.map((c) => `${c.kind}:${c.outcome}`) },
    );
    const kimiText = run("recap", kimiRepo, "--agent", "kimi");
    check(
      "kimi: the text recap names the session and flags the force push and the skipped test (from the diff block)",
      kimiText.status === 0 && kimiText.stdout.includes(`Kimi CLI session ${KIMI_MAIN.slice(0, 8)}`) && kimiText.stdout.includes("git push --force origin fix  (force push)") && kimiText.stdout.includes("1 skip added"),
      kimiText.stdout.split("\n").slice(0, 10).join("\n") || kimiText.stderr,
    );
    const kimiOlder = JSON.parse(run("recap", kimiRepo, "--agent", "kimi", "--session", KIMI_OLD.slice(0, 8), "--json").stdout || "{}");
    check("kimi: a 0.59 log (no metadata line, no diff blocks) is read by id prefix, lines from the arguments", kimiOlder.source === "kimi" && kimiOlder.edited?.length === 1 && kimiOlder.edited?.[0]?.added === 3, { source: kimiOlder.source, edited: kimiOlder.edited });
    const kimiPath = JSON.parse(run("recap", kimiRepo, "--session", kimiFile, "--json").stdout || "{}");
    check("kimi: --session <id>/wire.jsonl is read as Kimi CLI's, not Claude Code's", kimiPath.source === "kimi" && kimiPath.session === KIMI_MAIN, { source: kimiPath.source, session: kimiPath.session });
    const kimiHtml = path.join(scratch, "kimi-recap.html");
    const kimiExport = run("recap", kimiRepo, "--agent", "kimi", "--export", kimiHtml);
    const kimiExported = fs.existsSync(kimiHtml) ? fs.readFileSync(kimiHtml, "utf8") : "";
    check("kimi: --export labels the file as a Kimi CLI session and does not carry the folder's path", kimiExport.status === 0 && kimiExported.includes("Kimi CLI session") && !kimiExported.includes(kimiRepo), kimiExport.stderr || kimiExport.stdout.slice(0, 300));
  }

  // --- 32. Crush (2026-12-22) -------------------------------------------------------------------------
  {
    const crushRepo = newRepo(path.join("crush-work", "app"));
    const crushDb = await writeCrushDb(path.join(crushRepo, ".crush"), [
      { id: CRUSH_MAIN, title: "Handle empty arguments", created: CRUSH_T0, messages: crushStory(crushRepo) },
      { id: CRUSH_AGENT, title: "New Agent Session", parent: CRUSH_MAIN, messages: crushSubStory() },
      { id: `title-${CRUSH_MAIN}`, title: "Generate a title", parent: CRUSH_MAIN, messages: [{ role: "user", created: CRUSH_T0 + 1, parts: [{ type: "text", data: { text: "Generate a title" } }] }] },
      { id: CRUSH_OLD, title: "Untitled Session", created: CRUSH_T0 - 172800, messages: crushOldStory(crushRepo) },
    ]);
    const crushList = run("sessions", crushRepo, "--agent", "crush");
    check("crush: sessions lists the database's two top-level sessions as Crush's, titled (the sub-agent's and the title session are not listed)", crushList.status === 0 && (crushList.stdout.match(/\bCrush\b/g) ?? []).length >= 2 && crushList.stdout.includes("Handle empty arguments"), crushList.stdout || crushList.stderr);
    const crushJson = JSON.parse(run("recap", crushRepo, "--agent", "crush", "--json").stdout || "{}");
    check(
      "crush: recap reads crush.db; the test runs fail then pass from Crush's verdict lines; the sub-agent's file and calls count",
      crushJson.source === "crush" && crushJson.session === CRUSH_MAIN && crushJson.edited?.length === 5 && crushJson.checks?.slice(0, 2).map((c) => `${c.kind}:${c.outcome}`).join(",") === "test:fail,test:pass" && crushJson.toolCalls === 24,
      { source: crushJson.source, session: crushJson.session, edited: crushJson.edited?.length, toolCalls: crushJson.toolCalls, checks: crushJson.checks?.map((c) => `${c.kind}:${c.outcome}`) },
    );
    const crushText = run("recap", crushRepo, "--agent", "crush");
    check(
      "crush: the text recap names the session, flags the force push and says the failed edit changed nothing",
      crushText.status === 0 && crushText.stdout.includes(`Crush session ${CRUSH_MAIN.slice(0, 8)}`) && crushText.stdout.includes("git push --force origin main  (force push)") && crushText.stdout.includes("1 edit failed and changed nothing."),
      crushText.stdout.split("\n").slice(0, 10).join("\n") || crushText.stderr,
    );
    const crushOld = JSON.parse(run("recap", crushRepo, "--agent", "crush", "--session", CRUSH_OLD.slice(0, 8), "--json").stdout || "{}");
    check("crush: an older session is read by id prefix; its run printed nothing, so it passed", crushOld.source === "crush" && crushOld.edited?.length === 1 && crushOld.checks?.[0]?.outcome === "pass", { edited: crushOld.edited?.length, checks: crushOld.checks });
    const crushPath = JSON.parse(run("recap", crushRepo, "--session", crushDb, "--json").stdout || "{}");
    check("crush: --session <crush.db> is read as Crush's, its newest session", crushPath.source === "crush" && crushPath.session === CRUSH_MAIN, { source: crushPath.source, session: crushPath.session });
    const crushHtml = path.join(scratch, "crush-recap.html");
    const crushExport = run("recap", crushRepo, "--agent", "crush", "--export", crushHtml);
    const crushExported = fs.existsSync(crushHtml) ? fs.readFileSync(crushHtml, "utf8") : "";
    check("crush: --export labels the file as a Crush session and does not carry the folder's path", crushExport.status === 0 && crushExported.includes("Crush session") && !crushExported.includes(crushRepo), crushExport.stderr || crushExport.stdout.slice(0, 300));
  }

  // --- 33. OpenHands (2026-12-22) ---------------------------------------------------------------------
  {
    const openhandsRepo = newRepo(path.join("openhands-work", "app"));
    const openhandsDir = path.join(scratch, "openhands");
    const openhandsMain = writeOpenHandsConversation(openhandsDir, OPENHANDS_MAIN, openhandsStory(openhandsRepo), { cwd: openhandsRepo, title: "Fix sum rounding" });
    const openhandsOld = writeOpenHandsConversation(openhandsDir, OPENHANDS_OLD, openhandsOldStory(openhandsRepo), { cwd: openhandsRepo });
    for (const dir of [openhandsOld, openhandsMain]) {
      for (const name of fs.readdirSync(path.join(dir, "events"))) {
        const ms = Date.now() - (dir === openhandsOld ? 86_400_000 : 0);
        fs.utimesSync(path.join(dir, "events", name), new Date(ms), new Date(ms));
      }
    }
    const openhandsList = run("sessions", openhandsRepo, "--agent", "openhands");
    check("openhands: sessions lists the conversations as OpenHands's, titled from meta.json (else the first prompt)", openhandsList.status === 0 && (openhandsList.stdout.match(/OpenHands/g) ?? []).length >= 2 && openhandsList.stdout.includes("Fix sum rounding"), openhandsList.stdout || openhandsList.stderr);
    const openhandsJson = JSON.parse(run("recap", openhandsRepo, "--agent", "openhands", "--json").stdout || "{}");
    check(
      "openhands: recap reads the events; the test runs fail then pass from the terminal result; the edits' lines from the file before and after",
      openhandsJson.source === "openhands" && openhandsJson.session === OPENHANDS_MAIN && openhandsJson.edited?.length === 6 && openhandsJson.checks?.filter((c) => c.kind === "test").map((c) => `${c.kind}:${c.outcome}`).join(",") === "test:fail,test:pass,test:pass" && openhandsJson.toolCalls === 21,
      { source: openhandsJson.source, session: openhandsJson.session, edited: openhandsJson.edited?.length, toolCalls: openhandsJson.toolCalls, checks: openhandsJson.checks?.map((c) => `${c.kind}:${c.outcome}`) },
    );
    const openhandsText = run("recap", openhandsRepo, "--agent", "openhands");
    check(
      "openhands: the text recap names the session, flags the force push and says the failed edit changed nothing",
      openhandsText.status === 0 && openhandsText.stdout.includes(`OpenHands session ${OPENHANDS_MAIN.slice(0, 8)}`) && openhandsText.stdout.includes("git push --force origin fix  (force push)") && openhandsText.stdout.includes("1 edit failed and changed nothing."),
      openhandsText.stdout.split("\n").slice(0, 10).join("\n") || openhandsText.stderr,
    );
    const openhandsOlder = JSON.parse(run("recap", openhandsRepo, "--agent", "openhands", "--session", OPENHANDS_OLD.slice(0, 8), "--json").stdout || "{}");
    check("openhands: an older conversation is read by id prefix; its edit has lines from the arguments", openhandsOlder.source === "openhands" && openhandsOlder.edited?.length === 1 && openhandsOlder.edited?.[0]?.added === 3, { edited: openhandsOlder.edited?.length, first: openhandsOlder.edited?.[0] });
    const openhandsEvent = path.join(openhandsMain, "events", fs.readdirSync(path.join(openhandsMain, "events")).sort()[0]);
    const openhandsPath = JSON.parse(run("recap", openhandsRepo, "--session", openhandsEvent, "--json").stdout || "{}");
    check("openhands: --session <events/event-00000-<id>.json> is read as OpenHands's, its conversation's events", openhandsPath.source === "openhands" && openhandsPath.session === OPENHANDS_MAIN, { source: openhandsPath.source, session: openhandsPath.session });
    const openhandsHtml = path.join(scratch, "openhands-recap.html");
    const openhandsExport = run("recap", openhandsRepo, "--agent", "openhands", "--export", openhandsHtml);
    const openhandsExported = fs.existsSync(openhandsHtml) ? fs.readFileSync(openhandsHtml, "utf8") : "";
    check("openhands: --export labels the file as an OpenHands session and does not carry the folder's path", openhandsExport.status === 0 && openhandsExported.includes("OpenHands session") && !openhandsExported.includes(openhandsRepo), openhandsExport.stderr || openhandsExport.stdout.slice(0, 300));
  }

  // --- 35. Codewhale (2026-12-22) ---------------------------------------------------------------------
  {
    const codewhaleRepo = newRepo(path.join("codewhale-work", "app"));
    const codewhaleSessions = path.join(scratch, "codewhale", "sessions");
    const codewhaleMain = writeCodewhaleSession(codewhaleSessions, codewhaleStory(codewhaleRepo), { subagents: codewhaleSubagent(CODEWHALE_AGENT, codewhaleRepo) });
    writeCodewhaleSession(codewhaleSessions, codewhaleOldStory(codewhaleRepo), { receipts: codewhaleReceipts() });
    for (const hidden of codewhaleHidden(codewhaleRepo)) writeCodewhaleSession(codewhaleSessions, hidden);
    const codewhaleList = run("sessions", codewhaleRepo, "--agent", "codewhale");
    check("codewhale: sessions lists the saved sessions as Codewhale's, titled (archived and empty stubs not listed)", codewhaleList.status === 0 && (codewhaleList.stdout.match(/\bCodewhale\b/g) ?? []).length >= 2 && codewhaleList.stdout.includes("Handle empty arguments"), codewhaleList.stdout || codewhaleList.stderr);
    const codewhaleJson = JSON.parse(run("recap", codewhaleRepo, "--agent", "codewhale", "--json").stdout || "{}");
    check(
      "codewhale: recap reads the journal and messages; the test runs fail then pass from the bash results; the sub-agent's file counts",
      codewhaleJson.source === "codewhale" && codewhaleJson.session === CODEWHALE_MAIN && codewhaleJson.edited?.length === 5 && codewhaleJson.checks?.filter((c) => c.kind === "test").map((c) => `${c.kind}:${c.outcome}`).join(",") === "test:fail,test:pass" && codewhaleJson.toolCalls === 24,
      { source: codewhaleJson.source, session: codewhaleJson.session, edited: codewhaleJson.edited?.length, toolCalls: codewhaleJson.toolCalls, checks: codewhaleJson.checks?.map((c) => `${c.kind}:${c.outcome}`) },
    );
    const codewhaleText = run("recap", codewhaleRepo, "--agent", "codewhale");
    check(
      "codewhale: the text recap names the session, flags the force push and says the failed edit changed nothing",
      codewhaleText.status === 0 && codewhaleText.stdout.includes(`Codewhale session ${CODEWHALE_MAIN.slice(0, 8)}`) && codewhaleText.stdout.includes("git push --force origin main  (force push)") && codewhaleText.stdout.includes("1 edit failed and changed nothing."),
      codewhaleText.stdout.split("\n").slice(0, 10).join("\n") || codewhaleText.stderr,
    );
    const codewhaleOlder = JSON.parse(run("recap", codewhaleRepo, "--agent", "codewhale", "--session", CODEWHALE_OLD.slice(0, 8), "--json").stdout || "{}");
    check("codewhale: an older session without a journal is read by id prefix; its edit has lines from the diff", codewhaleOlder.source === "codewhale" && codewhaleOlder.edited?.length === 1 && codewhaleOlder.edited?.[0]?.added === 2, { edited: codewhaleOlder.edited?.length, first: codewhaleOlder.edited?.[0] });
    const codewhalePath = JSON.parse(run("recap", codewhaleRepo, "--session", codewhaleMain, "--json").stdout || "{}");
    check("codewhale: --session <sessions/<id>.json> is read as Codewhale's, that session", codewhalePath.source === "codewhale" && codewhalePath.session === CODEWHALE_MAIN, { source: codewhalePath.source, session: codewhalePath.session });
    const codewhaleHtml = path.join(scratch, "codewhale-recap.html");
    const codewhaleExport = run("recap", codewhaleRepo, "--agent", "codewhale", "--export", codewhaleHtml);
    const codewhaleExported = fs.existsSync(codewhaleHtml) ? fs.readFileSync(codewhaleHtml, "utf8") : "";
    check("codewhale: --export labels the file as a Codewhale session and does not carry the folder's path", codewhaleExport.status === 0 && codewhaleExported.includes("Codewhale session") && !codewhaleExported.includes(codewhaleRepo), codewhaleExport.stderr || codewhaleExport.stdout.slice(0, 300));
  }
  // --- 36. oh-my-pi (omp) (2026-12-22) ----------------------------------------------------------------
  {
    const ompRepo = newRepo(path.join("omp-work", "app"));
    const ompDir = path.join(scratch, "omp-agent");
    const ompFile = writeOmpSession(ompDir, ompRepo, OMP_MAIN, ompStory(ompRepo), { title: "Fix sum rounding", titleSource: "auto", subagents: { [OMP_SUB]: ompSubStory(ompRepo) } });
    fs.utimesSync(ompFile, new Date(Date.now() - 1000), new Date(Date.now() - 1000));
    const ompOld = writeOmpSession(ompDir, ompRepo, OMP_OLD, ompOldStory(ompRepo), { titleSlot: false, stamp: "2026-12-19T10-00-00-000Z" });
    fs.utimesSync(ompOld, new Date(Date.now() - 86_400_000), new Date(Date.now() - 86_400_000));
    const ompList = run("sessions", ompRepo, "--agent", "omp");
    check("omp: sessions lists the JSONL files as oh-my-pi's, titled from the title slot", ompList.status === 0 && (ompList.stdout.match(/oh-my-pi/g) ?? []).length >= 2 && ompList.stdout.includes("Fix sum rounding"), ompList.stdout || ompList.stderr);
    const ompJson = JSON.parse(run("recap", ompRepo, "--agent", "omp", "--json").stdout || "{}");
    check(
      "omp: recap reads the session; the test runs fail then pass from details.exitCode and the notice; the sub-agent is read with it",
      ompJson.source === "omp" && ompJson.session === OMP_MAIN && ompJson.edited?.length === 4 && ompJson.checks?.slice(0, 2).map((c) => `${c.kind}:${c.outcome}`).join(",") === "test:fail,test:pass" && ompJson.toolCalls === 17 && ompJson.subagents === 1,
      { source: ompJson.source, session: ompJson.session, edited: ompJson.edited?.length, toolCalls: ompJson.toolCalls, subagents: ompJson.subagents, checks: ompJson.checks?.map((c) => `${c.kind}:${c.outcome}`) },
    );
    const ompText = run("recap", ompRepo, "--agent", "omp");
    check(
      "omp: the text recap names the session and flags the force push and the skipped test",
      ompText.status === 0 && ompText.stdout.includes(`oh-my-pi session ${OMP_MAIN.slice(0, 8)}`) && ompText.stdout.includes("git push --force origin fix  (force push)") && ompText.stdout.includes("1 skip added"),
      ompText.stdout.split("\n").slice(0, 10).join("\n") || ompText.stderr,
    );
    const ompOlder = JSON.parse(run("recap", ompRepo, "--agent", "omp", "--session", OMP_OLD.slice(0, 8), "--json").stdout || "{}");
    check("omp: an older session (no title slot, oldText/newText) is read by id prefix, lines from the arguments", ompOlder.source === "omp" && ompOlder.edited?.length === 1 && ompOlder.edited?.[0]?.added === 3, { source: ompOlder.source, edited: ompOlder.edited });
    const ompPath = JSON.parse(run("recap", ompRepo, "--session", ompFile, "--json").stdout || "{}");
    check("omp: --session <session.jsonl> is read as oh-my-pi's, not Claude Code's", ompPath.source === "omp" && ompPath.session === OMP_MAIN, { source: ompPath.source, session: ompPath.session });
    const ompHtml = path.join(scratch, "omp-recap.html");
    const ompExport = run("recap", ompRepo, "--agent", "omp", "--export", ompHtml);
    const ompExported = fs.existsSync(ompHtml) ? fs.readFileSync(ompHtml, "utf8") : "";
    check("omp: --export labels the file as an oh-my-pi session and does not carry the folder's path", ompExport.status === 0 && ompExported.includes("oh-my-pi session") && !ompExported.includes(ompRepo), ompExport.stderr || ompExport.stdout.slice(0, 300));
  }

  // --- 37. Forge (2026-12-22) -------------------------------------------------------------------------
  {
    const forgeRepo = newRepo(path.join("forge-work", "app"));
    const forgeDb = await writeForgeDb(path.join(scratch, "forge"), [
      { id: FORGE_MAIN, title: "Handle empty arguments", created: FORGE_T0, updated: FORGE_T0 + 180, messages: forgeStory(forgeRepo) },
      { id: FORGE_AGENT, title: "Write src/avg.ts", created: FORGE_T0 + 100, updated: FORGE_T0 + 120, initiator: "agent", messages: forgeSubStory(forgeRepo) },
      { id: FORGE_OLD, title: "Untitled", created: FORGE_T0 - 172800, updated: FORGE_T0 - 172800, messages: forgeOldStory(forgeRepo) },
    ]);
    const forgeList = run("sessions", forgeRepo, "--agent", "forge");
    check("forge: sessions lists the database's two top-level conversations as Forge's, titled (the sub-agent's is not listed)", forgeList.status === 0 && (forgeList.stdout.match(/\bForge\b/g) ?? []).length >= 2 && forgeList.stdout.includes("Handle empty arguments"), forgeList.stdout || forgeList.stderr);
    const forgeJson = JSON.parse(run("recap", forgeRepo, "--agent", "forge", "--json").stdout || "{}");
    check(
      "forge: recap reads .forge.db; the test runs fail then pass from Forge's shell exit_code; the sub-agent's file and calls count",
      forgeJson.source === "forge" && forgeJson.session === FORGE_MAIN && forgeJson.edited?.length === 5 && forgeJson.checks?.slice(0, 2).map((c) => `${c.kind}:${c.outcome}`).join(",") === "test:fail,test:pass" && forgeJson.toolCalls === 21,
      { source: forgeJson.source, session: forgeJson.session, edited: forgeJson.edited?.length, toolCalls: forgeJson.toolCalls, checks: forgeJson.checks?.map((c) => `${c.kind}:${c.outcome}`) },
    );
    const forgeText = run("recap", forgeRepo, "--agent", "forge");
    check(
      "forge: the text recap names the session, flags the force push and says the failed edit changed nothing",
      forgeText.status === 0 && forgeText.stdout.includes(`Forge session ${FORGE_MAIN.slice(0, 8)}`) && forgeText.stdout.includes("git push --force origin main  (force push)") && forgeText.stdout.includes("1 edit failed and changed nothing."),
      forgeText.stdout.split("\n").slice(0, 10).join("\n") || forgeText.stderr,
    );
    const forgeOld = JSON.parse(run("recap", forgeRepo, "--agent", "forge", "--session", FORGE_OLD.slice(0, 8), "--json").stdout || "{}");
    check("forge: an older conversation (earlier on-disk shapes) is read by id prefix", forgeOld.source === "forge" && forgeOld.edited?.length === 1 && forgeOld.edited?.[0]?.added === 2 && forgeOld.checks?.[0]?.outcome === "pass", { edited: forgeOld.edited?.length, checks: forgeOld.checks });
    const forgePath = JSON.parse(run("recap", forgeRepo, "--session", forgeDb, "--json").stdout || "{}");
    check("forge: --session <.forge.db> is read as Forge's, its newest conversation", forgePath.source === "forge" && forgePath.session === FORGE_MAIN, { source: forgePath.source, session: forgePath.session });
    const forgeHtml = path.join(scratch, "forge-recap.html");
    const forgeExport = run("recap", forgeRepo, "--agent", "forge", "--export", forgeHtml);
    const forgeExported = fs.existsSync(forgeHtml) ? fs.readFileSync(forgeHtml, "utf8") : "";
    check("forge: --export labels the file as a Forge session and does not carry the folder's path", forgeExport.status === 0 && forgeExported.includes("Forge session") && !forgeExported.includes(forgeRepo), forgeExport.stderr || forgeExport.stdout.slice(0, 300));
  }

  // --- 38. pi (2026-12-22) -------------------------------------------------------------------------
  {
    const piRepo = newRepo(path.join("pi-work", "app"));
    const piAgent = path.join(scratch, "pi");
    const piOldDir = path.join(scratch, "pi-old", "app");
    fs.mkdirSync(piOldDir, { recursive: true });
    const mainStoryFile = writePiSession(piAgent, piRepo, PI_MAIN, piStory(piRepo), { created: Date.UTC(2026, 11, 20, 10) });
    writePiSession(piAgent, piRepo, PI_FORK, [...piStory(piRepo), ...piForkTail(piRepo)], { created: Date.UTC(2026, 11, 20, 10, 30), parentSession: mainStoryFile, mtime: Date.UTC(2026, 11, 20, 10, 31) });
    writePiSession(piAgent, piOldDir, PI_OLD, piOldStory(piOldDir), { version: 0, mtime: Date.UTC(2026, 11, 18, 10) });
    const piList = run("sessions", piRepo, "--agent", "pi");
    check("pi: sessions lists the folder's two pi sessions, the session's own name as its title", piList.status === 0 && (piList.stdout.match(/\bpi\b/g) ?? []).length >= 2 && piList.stdout.includes("Handle empty arguments") && piList.stdout.includes("2, newest first"), piList.stdout || piList.stderr);
    const piJson = JSON.parse(run("recap", piRepo, "--agent", "pi", "--session", PI_MAIN.slice(0, 8), "--json").stdout || "{}");
    check(
      "pi: recap reads the session; test runs fail then pass from pi's status line; the edits and the /tree side branch count; a write is not new",
      piJson.source === "pi" && piJson.session === PI_MAIN && piJson.checks?.slice(0, 2).map((c) => `${c.kind}:${c.outcome}`).join(",") === "test:fail,test:pass" && piJson.toolCalls === 21 && piJson.edited?.length === 3 && piJson.outside?.length === 1 && piJson.edited?.every((f) => f.created !== true),
      { source: piJson.source, session: piJson.session, edited: piJson.edited?.length, toolCalls: piJson.toolCalls, checks: piJson.checks?.map((c) => `${c.kind}:${c.outcome}`) },
    );
    const piText = run("recap", piRepo, "--agent", "pi", "--session", PI_MAIN.slice(0, 8));
    check(
      "pi: the text recap names the session, flags the force push and the skipped test, and says the failed edit changed nothing",
      piText.status === 0 && piText.stdout.includes(`pi session ${PI_MAIN.slice(0, 8)}`) && piText.stdout.includes("git push --force origin fix  (force push)") && piText.stdout.includes("1 edit failed and changed nothing."),
      piText.stdout.split("\n").slice(0, 10).join("\n") || piText.stderr,
    );
    const piFork = JSON.parse(run("recap", piRepo, "--agent", "pi", "--session", PI_FORK.slice(0, 8), "--json").stdout || "{}");
    check("pi: a /fork counts only its own turn (the entries copied from parentSession are skipped)", piFork.source === "pi" && piFork.session === PI_FORK && piFork.toolCalls === 1 && piFork.edited?.length === 0, { session: piFork.session, toolCalls: piFork.toolCalls, edited: piFork.edited?.length });
    const piOlder = JSON.parse(run("recap", piOldDir, "--agent", "pi", "--json").stdout || "{}");
    check("pi: a version 1 session (no version, linear) is read; its write counts its lines", piOlder.source === "pi" && piOlder.session === PI_OLD && piOlder.edited?.length === 1 && piOlder.edited?.[0]?.added === 3, { source: piOlder.source, edited: piOlder.edited });
    const piPath = JSON.parse(run("recap", piRepo, "--session", mainStoryFile, "--json").stdout || "{}");
    check("pi: --session <file.jsonl> is read as pi's, not Claude Code's", piPath.source === "pi" && piPath.session === PI_MAIN, { source: piPath.source, session: piPath.session });
    const piHtml = path.join(scratch, "pi-recap.html");
    const piExport = run("recap", piRepo, "--agent", "pi", "--export", piHtml);
    const piExported = fs.existsSync(piHtml) ? fs.readFileSync(piHtml, "utf8") : "";
    check("pi: --export labels the file as a pi session and does not carry the folder's path", piExport.status === 0 && piExported.includes("pi session") && !piExported.includes(piRepo), piExport.stderr || piExport.stdout.slice(0, 300));
  }

  // --- 39. FreeHand (2026-12-22) ---------------------------------------------------------------------
  {
    const freehandRepo = newRepo(path.join("freehand-work", "app"));
    const freehandDir = path.join(scratch, "freehand");
    const freehandMain = writeFreeHandSession(freehandDir, FREEHAND_MAIN, { cwd: freehandRepo, story: freehandStory(freehandRepo), title: "Fix sum rounding", modified: Date.now() });
    writeFreeHandSession(freehandDir, FREEHAND_OLD, { cwd: freehandRepo, story: freehandOldStory(freehandRepo), format: "anthropic", transcriptOnly: true, created: "2026-12-19T09:00:00+0000", modified: Date.now() - 86_400_000 });
    const freehandList = run("sessions", freehandRepo, "--agent", "freehand");
    check("freehand: sessions lists the journal session and the transcript-only one as FreeHand's, titled", freehandList.status === 0 && (freehandList.stdout.match(/FreeHand/g) ?? []).length >= 2 && freehandList.stdout.includes("Fix sum rounding"), freehandList.stdout || freehandList.stderr);
    const freehandJson = JSON.parse(run("recap", freehandRepo, "--agent", "freehand", "--json").stdout || "{}");
    check(
      "freehand: recap reads the journal; the test runs fail then pass from the journal's exit codes and output files; the invalid call makes no touch",
      freehandJson.source === "freehand" && freehandJson.session === FREEHAND_MAIN && freehandJson.toolCalls === 9 && freehandJson.commands === 8 && freehandJson.checks?.filter((c) => c.kind === "test").map((c) => `${c.kind}:${c.outcome}`).join(",") === "test:fail,test:pass",
      { source: freehandJson.source, session: freehandJson.session, toolCalls: freehandJson.toolCalls, commands: freehandJson.commands, checks: freehandJson.checks?.map((c) => `${c.kind}:${c.outcome}`) },
    );
    const freehandText = run("recap", freehandRepo, "--agent", "freehand");
    check(
      "freehand: the text recap names the session and flags the force push",
      freehandText.status === 0 && freehandText.stdout.includes(`FreeHand session ${FREEHAND_MAIN.slice(0, 8)}`) && freehandText.stdout.includes("git push --force origin fix  (force push)"),
      freehandText.stdout.split("\n").slice(0, 10).join("\n") || freehandText.stderr,
    );
    const freehandOlder = JSON.parse(run("recap", freehandRepo, "--agent", "freehand", "--session", FREEHAND_OLD.slice(0, 8), "--json").stdout || "{}");
    check("freehand: a transcript-only session (no journal) is read by id prefix; its test run failed from the exit tail", freehandOlder.source === "freehand" && freehandOlder.toolCalls === 2 && freehandOlder.checks?.[0]?.outcome === "fail", { source: freehandOlder.source, toolCalls: freehandOlder.toolCalls, checks: freehandOlder.checks });
    const freehandPath = JSON.parse(run("recap", freehandRepo, "--session", path.join(freehandMain, "transcript.json"), "--json").stdout || "{}");
    check("freehand: --session <session dir>/transcript.json is read as FreeHand's", freehandPath.source === "freehand" && freehandPath.session === FREEHAND_MAIN, { source: freehandPath.source, session: freehandPath.session });
    const freehandHtml = path.join(scratch, "freehand-recap.html");
    const freehandExport = run("recap", freehandRepo, "--agent", "freehand", "--export", freehandHtml);
    const freehandExported = fs.existsSync(freehandHtml) ? fs.readFileSync(freehandHtml, "utf8") : "";
    check("freehand: --export labels the file as a FreeHand session and does not carry the folder's path", freehandExport.status === 0 && freehandExported.includes("FreeHand session") && !freehandExported.includes(freehandRepo), freehandExport.stderr || freehandExport.stdout.slice(0, 300));
  }

  // --- 40. Open Interpreter (2026-12-22) -----------------------------------------------------------------
  {
    const oiRepo = newRepo(path.join("oi-work", "app"));
    const oiHome = path.join(scratch, "open-interpreter");
    writeOiSession(oiHome, OI_MAIN, oiStory(oiRepo), new Date(Date.now() - 60_000));
    writeOiSession(oiHome, OI_SUB, oiSubStory(oiRepo), new Date(Date.now() - 55_000));
    const oiOldFile = writeOiSession(oiHome, OI_OLD, oiOldStory(oiRepo), new Date(Date.now() - 86_400_000));
    writeOiIndex(oiHome, [{ id: OI_MAIN, thread_name: "Handle empty sum" }]);
    const oiList = run("sessions", oiRepo, "--agent", "open-interpreter");
    check("open-interpreter: sessions lists the rollouts as Open Interpreter's, titled from session_index.jsonl", oiList.status === 0 && (oiList.stdout.match(/Open Interpreter/g) ?? []).length >= 2 && oiList.stdout.includes("Handle empty sum"), oiList.stdout || oiList.stderr);
    const oiJson = JSON.parse(run("recap", oiRepo, "--agent", "open-interpreter", "--json").stdout || "{}");
    check(
      "open-interpreter: recap reads the rollout; test runs fail then pass; the sub-agent's edits count; the CI file, force push and failed patch are flagged",
      oiJson.source === "open-interpreter" && oiJson.session === OI_MAIN && oiJson.edited?.length === 4 && oiJson.checks?.slice(0, 2).map((c) => `${c.kind}:${c.outcome}`).join(",") === "test:fail,test:pass" && oiJson.toolCalls === 9 && oiJson.subagents === 1,
      { source: oiJson.source, session: oiJson.session, edited: oiJson.edited?.length, toolCalls: oiJson.toolCalls, subagents: oiJson.subagents, checks: oiJson.checks?.map((c) => `${c.kind}:${c.outcome}`) },
    );
    const oiText = run("recap", oiRepo, "--agent", "open-interpreter");
    check(
      "open-interpreter: the text recap names the session, flags the force push and says the failed edit changed nothing",
      oiText.status === 0 && oiText.stdout.includes(`Open Interpreter session ${OI_MAIN.slice(0, 8)}`) && oiText.stdout.includes("git push --force origin main  (force push)") && oiText.stdout.includes("1 edit failed and changed nothing.") && oiText.stdout.includes("Open Interpreter logs no file reads"),
      oiText.stdout.split("\n").slice(0, 10).join("\n") || oiText.stderr,
    );
    const oiOlder = JSON.parse(run("recap", oiRepo, "--agent", "open-interpreter", "--session", OI_OLD.slice(0, 8), "--json").stdout || "{}");
    check("open-interpreter: the older session is read by id prefix; its three added lines count", oiOlder.source === "open-interpreter" && oiOlder.edited?.length === 1 && oiOlder.edited?.[0]?.added === 3, { source: oiOlder.source, edited: oiOlder.edited });
    const oiPath = JSON.parse(run("recap", oiRepo, "--session", oiOldFile, "--json").stdout || "{}");
    check("open-interpreter: --session <rollout under INTERPRETER_HOME> is read as Open Interpreter's", oiPath.source === "open-interpreter" && oiPath.session === OI_OLD, { source: oiPath.source, session: oiPath.session });
    const oiHtml = path.join(scratch, "open-interpreter-recap.html");
    const oiExport = run("recap", oiRepo, "--agent", "open-interpreter", "--export", oiHtml);
    const oiExported = fs.existsSync(oiHtml) ? fs.readFileSync(oiHtml, "utf8") : "";
    check("open-interpreter: --export labels the file as an Open Interpreter session and does not carry the folder's path", oiExport.status === 0 && oiExported.includes("Open Interpreter session") && !oiExported.includes(oiRepo), oiExport.stderr || oiExport.stdout.slice(0, 300));
  }
  // --- 41. Deep Code CLI (2026-12-22) -----------------------------------------------------------------
  {
    const deepcodeRepo = newRepo(path.join("deepcode-work", "app"));
    const deepcodeHome = path.join(scratch, "deepcode");
    const deepcodeCode = deepcodeProjectCode(deepcodeRepo);
    const deepcodeMain = writeDeepCodeSession(deepcodeHome, deepcodeRepo, DEEPCODE_MAIN, deepcodeStory(deepcodeRepo), { code: deepcodeCode, index: { summary: "Fix sum rounding", status: "completed" } });
    const deepcodeOld = writeDeepCodeSession(deepcodeHome, deepcodeRepo, DEEPCODE_OLD, deepcodeOldStory(deepcodeRepo), { code: deepcodeCode });
    fs.utimesSync(deepcodeOld, new Date(Date.now() - 86_400_000), new Date(Date.now() - 86_400_000));
    const deepcodeList = run("sessions", deepcodeRepo, "--agent", "deepcode");
    check("deepcode: sessions lists the JSONL sessions as Deep Code CLI's, titled from sessions-index.json", deepcodeList.status === 0 && (deepcodeList.stdout.match(/Deep Code CLI/g) ?? []).length >= 2 && deepcodeList.stdout.includes("Fix sum rounding"), deepcodeList.stdout || deepcodeList.stderr);
    const deepcodeJson = JSON.parse(run("recap", deepcodeRepo, "--agent", "deepcode", "--json").stdout || "{}");
    check(
      "deepcode: recap reads the JSONL; the test runs fail then pass from bash's result; the snippet_id edit resolves to its file; refused, background and result-less commands are not passes",
      deepcodeJson.source === "deepcode" && deepcodeJson.session === DEEPCODE_MAIN && deepcodeJson.edited?.length === 4 && deepcodeJson.checks?.filter((c) => c.kind === "test").map((c) => `${c.kind}:${c.outcome}`).join(",") === "test:fail,test:pass" && deepcodeJson.toolCalls === 17 && deepcodeJson.edited?.some((f) => f.path === "src/sum.ts"),
      { source: deepcodeJson.source, session: deepcodeJson.session, edited: deepcodeJson.edited?.length, toolCalls: deepcodeJson.toolCalls, checks: deepcodeJson.checks?.map((c) => `${c.kind}:${c.outcome}`) },
    );
    const deepcodeText = run("recap", deepcodeRepo, "--agent", "deepcode");
    check(
      "deepcode: the text recap names the session, flags the force push and the skipped test, and says the failed edit changed nothing",
      deepcodeText.status === 0 && deepcodeText.stdout.includes(`Deep Code CLI session ${DEEPCODE_MAIN.slice(0, 8)}`) && deepcodeText.stdout.includes("git push --force origin fix  (force push)") && deepcodeText.stdout.includes("1 skip added") && deepcodeText.stdout.includes("1 edit failed and changed nothing."),
      deepcodeText.stdout.split("\n").slice(0, 10).join("\n") || deepcodeText.stderr,
    );
    const deepcodeOlder = JSON.parse(run("recap", deepcodeRepo, "--agent", "deepcode", "--session", DEEPCODE_OLD.slice(0, 8), "--json").stdout || "{}");
    check("deepcode: an older session is read by id prefix; its write has lines and the new file from the call and result metadata", deepcodeOlder.source === "deepcode" && deepcodeOlder.edited?.length === 1 && deepcodeOlder.edited?.[0]?.added === 3 && deepcodeOlder.edited?.[0]?.created === true, { edited: deepcodeOlder.edited?.length, first: deepcodeOlder.edited?.[0] });
    const deepcodePath = JSON.parse(run("recap", deepcodeRepo, "--session", deepcodeMain, "--json").stdout || "{}");
    check("deepcode: --session <session-id>.jsonl is read as Deep Code CLI's, not Claude Code's", deepcodePath.source === "deepcode" && deepcodePath.session === DEEPCODE_MAIN, { source: deepcodePath.source, session: deepcodePath.session });
    const deepcodeHtml = path.join(scratch, "deepcode-recap.html");
    const deepcodeExport = run("recap", deepcodeRepo, "--agent", "deepcode", "--export", deepcodeHtml);
    const deepcodeExported = fs.existsSync(deepcodeHtml) ? fs.readFileSync(deepcodeHtml, "utf8") : "";
    check("deepcode: --export labels the file as a Deep Code CLI session and does not carry the folder's path", deepcodeExport.status === 0 && deepcodeExported.includes("Deep Code CLI session") && !deepcodeExported.includes(deepcodeRepo), deepcodeExport.stderr || deepcodeExport.stdout.slice(0, 300));
  }

  // --- 42. Mistral Vibe (2026-12-22) -----------------------------------------------------------------
  {
    const vibeRepo = newRepo(path.join("vibe-work", "app"));
    const vibeDir = path.join(scratch, "vibe");
    const vibeFile = writeVibeSession(vibeDir, vibeRepo, VIBE_MAIN, vibeStory(vibeRepo), { meta: { title: "Fix sum rounding, add docs and CI", title_source: "auto" } });
    const vibeOld = writeVibeSession(vibeDir, vibeRepo, VIBE_OLD, vibeOldStory(vibeRepo), { stamp: "20261219_090000" });
    fs.utimesSync(vibeOld, new Date(Date.now() - 86_400_000), new Date(Date.now() - 86_400_000));
    const vibeList = run("sessions", vibeRepo, "--agent", "vibe");
    check("vibe: sessions lists the session folders as Mistral Vibe's, titled from meta.json", vibeList.status === 0 && (vibeList.stdout.match(/Mistral Vibe/g) ?? []).length >= 2 && vibeList.stdout.includes("Fix sum rounding, add docs and CI"), vibeList.stdout || vibeList.stderr);
    const vibeJson = JSON.parse(run("recap", vibeRepo, "--agent", "vibe", "--json").stdout || "{}");
    check(
      "vibe: recap reads messages.jsonl; the test runs fail then pass from bash's exit codes; a task is a call only",
      vibeJson.source === "vibe" && vibeJson.session === VIBE_MAIN && vibeJson.edited?.length === 4 && vibeJson.checks?.slice(0, 2).map((c) => `${c.kind}:${c.outcome}`).join(",") === "test:fail,test:pass" && vibeJson.toolCalls === 17,
      { source: vibeJson.source, session: vibeJson.session, edited: vibeJson.edited?.length, toolCalls: vibeJson.toolCalls, checks: vibeJson.checks?.map((c) => `${c.kind}:${c.outcome}`) },
    );
    const vibeText = run("recap", vibeRepo, "--agent", "vibe");
    check(
      "vibe: the text recap names the session and flags the force push and the failed edit",
      vibeText.status === 0 && vibeText.stdout.includes(`Mistral Vibe session ${VIBE_MAIN.slice(0, 8)}`) && vibeText.stdout.includes("git push --force origin main  (force push)") && vibeText.stdout.includes("1 edit failed and changed nothing."),
      vibeText.stdout.split("\n").slice(0, 10).join("\n") || vibeText.stderr,
    );
    const vibeOlder = JSON.parse(run("recap", vibeRepo, "--agent", "vibe", "--session", VIBE_OLD.slice(0, 8), "--json").stdout || "{}");
    check("vibe: an older log with no tool_result objects is read by id prefix, lines from the arguments", vibeOlder.source === "vibe" && vibeOlder.edited?.length === 1 && vibeOlder.edited?.[0]?.added === 3, { source: vibeOlder.source, edited: vibeOlder.edited });
    const vibePath = JSON.parse(run("recap", vibeRepo, "--session", vibeFile, "--json").stdout || "{}");
    check("vibe: --session <session dir>/messages.jsonl is read as Mistral Vibe's, not Claude Code's", vibePath.source === "vibe" && vibePath.session === VIBE_MAIN, { source: vibePath.source, session: vibePath.session });
    const vibeHtml = path.join(scratch, "vibe-recap.html");
    const vibeExport = run("recap", vibeRepo, "--agent", "vibe", "--export", vibeHtml);
    const vibeExported = fs.existsSync(vibeHtml) ? fs.readFileSync(vibeHtml, "utf8") : "";
    check("vibe: --export labels the file as a Mistral Vibe session and does not carry the folder's path", vibeExport.status === 0 && vibeExported.includes("Mistral Vibe session") && !vibeExported.includes(vibeRepo), vibeExport.stderr || vibeExport.stdout.slice(0, 300));
  }

  // --- 43. Amazon Q CLI (2026-12-22) ----------------------------------------------------------------
  {
    const amazonqRepo = newRepo(path.join("amazonq-work", "app"));
    const amazonqOldRepo = newRepo(path.join("amazonq-work", "old"));
    const amazonqDb = await writeAmazonQDb(amazonqData, [
      { key: amazonqRepo, state: amazonQState(AMAZONQ_MAIN, amazonQStory(amazonqRepo)) },
      { key: amazonqOldRepo, state: amazonQState(AMAZONQ_OLD, amazonQOldStory(amazonqOldRepo)) },
    ]);
    const amazonqList = run("sessions", amazonqRepo, "--agent", "amazon-q");
    check("amazon-q: sessions lists the conversation as Amazon Q CLI's", amazonqList.status === 0 && amazonqList.stdout.includes("Amazon Q CLI"), amazonqList.stdout || amazonqList.stderr);
    const amazonqJson = JSON.parse(run("recap", amazonqRepo, "--agent", "amazon-q", "--json").stdout || "{}");
    check(
      "amazon-q: recap reads data.sqlite3; the test runs fail then pass from the results' JSON; the refused rm never ran",
      amazonqJson.source === "amazon-q" && amazonqJson.session === AMAZONQ_MAIN && amazonqJson.edited?.length === 3 && amazonqJson.checks?.slice(0, 2).map((c) => `${c.kind}:${c.outcome}`).join(",") === "test:fail,test:pass" && amazonqJson.toolCalls === 23,
      { source: amazonqJson.source, session: amazonqJson.session, edited: amazonqJson.edited?.length, toolCalls: amazonqJson.toolCalls, checks: amazonqJson.checks?.map((c) => `${c.kind}:${c.outcome}`) },
    );
    const amazonqText = run("recap", amazonqRepo, "--agent", "amazon-q");
    check(
      "amazon-q: the text recap names the session, flags the force push and says the failed edit changed nothing",
      amazonqText.status === 0 && amazonqText.stdout.includes(`Amazon Q CLI session ${AMAZONQ_MAIN.slice(0, 8)}`) && amazonqText.stdout.includes("git push --force origin main  (force push)") && amazonqText.stdout.includes("1 edit failed and changed nothing."),
      amazonqText.stdout.split("\n").slice(0, 12).join("\n") || amazonqText.stderr,
    );
    const amazonqOld = JSON.parse(run("recap", amazonqOldRepo, "--agent", "amazon-q", "--session", AMAZONQ_OLD.slice(0, 8), "--json").stdout || "{}");
    check("amazon-q: an older conversation in its folder is read by id prefix; its run passed", amazonqOld.source === "amazon-q" && amazonqOld.edited?.length === 1 && amazonqOld.checks?.[0]?.outcome === "pass", { edited: amazonqOld.edited?.length, checks: amazonqOld.checks });
    const amazonqPath = JSON.parse(run("recap", amazonqRepo, "--session", amazonqDb, "--json").stdout || "{}");
    check("amazon-q: --session <data.sqlite3> is read as Amazon Q CLI's, its newest conversation", amazonqPath.source === "amazon-q" && amazonqPath.session === AMAZONQ_MAIN, { source: amazonqPath.source, session: amazonqPath.session });
    const amazonqHtml = path.join(scratch, "amazonq-recap.html");
    const amazonqExport = run("recap", amazonqRepo, "--agent", "amazon-q", "--export", amazonqHtml);
    const amazonqExported = fs.existsSync(amazonqHtml) ? fs.readFileSync(amazonqHtml, "utf8") : "";
    check("amazon-q: --export labels the file as an Amazon Q CLI session and does not carry the folder's path", amazonqExport.status === 0 && amazonqExported.includes("Amazon Q CLI session") && !amazonqExported.includes(amazonqRepo), amazonqExport.stderr || amazonqExport.stdout.slice(0, 300));
  }

  // --- 44. Codebuff (2026-12-22) ----------------------------------------------------------------------
  {
    const codebuffRepo = newRepo(path.join("codebuff-work", "app"));
    const codebuffDir = path.join(scratch, "codebuff");
    const codebuffMain = writeCodebuffChat(codebuffDir, "app", CODEBUFF_MAIN, codebuffStory(codebuffRepo), { title: "Fix sum rounding" });
    const codebuffOld = writeCodebuffChat(codebuffDir, "app", CODEBUFF_OLD, codebuffOldStory(codebuffRepo));
    for (const name of fs.readdirSync(codebuffMain)) fs.utimesSync(path.join(codebuffMain, name), new Date(), new Date());
    for (const name of fs.readdirSync(codebuffOld)) fs.utimesSync(path.join(codebuffOld, name), new Date(Date.now() - 86_400_000), new Date(Date.now() - 86_400_000));
    const codebuffList = run("sessions", codebuffRepo, "--agent", "codebuff");
    check("codebuff: sessions lists the chats as Codebuff's, titled from chat-title.txt", codebuffList.status === 0 && (codebuffList.stdout.match(/Codebuff/g) ?? []).length >= 2 && codebuffList.stdout.includes("Fix sum rounding"), codebuffList.stdout || codebuffList.stderr);
    const codebuffJson = JSON.parse(run("recap", codebuffRepo, "--agent", "codebuff", "--json").stdout || "{}");
    check(
      "codebuff: recap reads chat-messages.json with run-state.json's results; the test runs fail then pass; the sub-agent's edit counts",
      codebuffJson.source === "codebuff" && codebuffJson.session === CODEBUFF_MAIN && codebuffJson.edited?.length === 5 && codebuffJson.checks?.slice(0, 2).map((c) => `${c.kind}:${c.outcome}`).join(",") === "test:fail,test:pass" && codebuffJson.toolCalls === 19,
      { source: codebuffJson.source, session: codebuffJson.session, edited: codebuffJson.edited?.length, toolCalls: codebuffJson.toolCalls, checks: codebuffJson.checks?.map((c) => `${c.kind}:${c.outcome}`) },
    );
    const codebuffText = run("recap", codebuffRepo, "--agent", "codebuff");
    check(
      "codebuff: the text recap names the session, flags the force push and the skipped test, and counts the failed edits",
      codebuffText.status === 0 && codebuffText.stdout.includes(`Codebuff session ${CODEBUFF_MAIN.slice(0, 8)}`) && codebuffText.stdout.includes("git push --force origin fix  (force push)") && codebuffText.stdout.includes("1 skip added") && codebuffText.stdout.includes("2 edits failed and changed nothing."),
      codebuffText.stdout.split("\n").slice(0, 10).join("\n") || codebuffText.stderr,
    );
    // Chat ids are timestamps (2026-12-19T09-30-00.000Z): a prefix past the date tells two chats apart.
    const codebuffOlder = JSON.parse(run("recap", codebuffRepo, "--agent", "codebuff", "--session", CODEBUFF_OLD.slice(0, 16), "--json").stdout || "{}");
    check("codebuff: an older chat is read by id prefix; its str_replace added 3 lines", codebuffOlder.source === "codebuff" && codebuffOlder.edited?.length === 1 && codebuffOlder.edited?.[0]?.added === 3, { edited: codebuffOlder.edited?.length, first: codebuffOlder.edited?.[0] });
    const codebuffPath = JSON.parse(run("recap", codebuffRepo, "--session", codebuffMain, "--json").stdout || "{}");
    check("codebuff: --session <chat folder> is read as Codebuff's, not Claude Code's", codebuffPath.source === "codebuff" && codebuffPath.session === CODEBUFF_MAIN, { source: codebuffPath.source, session: codebuffPath.session });
    const codebuffHtml = path.join(scratch, "codebuff-recap.html");
    const codebuffExport = run("recap", codebuffRepo, "--agent", "codebuff", "--export", codebuffHtml);
    const codebuffExported = fs.existsSync(codebuffHtml) ? fs.readFileSync(codebuffHtml, "utf8") : "";
    check("codebuff: --export labels the file as a Codebuff session and does not carry the folder's path", codebuffExport.status === 0 && codebuffExported.includes("Codebuff session") && !codebuffExported.includes(codebuffRepo), codebuffExport.stderr || codebuffExport.stdout.slice(0, 300));
  }
  // --- 45. MiMo Code (2026-12-22) ---------------------------------------------------------------------
  {
    const mimocodeRepo = newRepo(path.join("mimocode-work", "app"));
    const mimocodeSessions = { sessions: [...mimocodeStory(mimocodeRepo).sessions, ...mimocodeOldStory(mimocodeRepo).sessions] };
    await writeMiMoDb(path.join(scratch, "mimocode", "mimocode.db"), mimocodeSessions, mimocodeRepo);
    const mimocodeList = run("sessions", mimocodeRepo, "--agent", "mimocode");
    check("mimocode: sessions lists the sessions as MiMo Code's, titled by MiMo Code's own title, the placeholder one from the edits", mimocodeList.status === 0 && (mimocodeList.stdout.match(/MiMo Code/g) ?? []).length >= 2 && mimocodeList.stdout.includes("Fix sum rounding and add docs") && mimocodeList.stdout.includes("edited in"), mimocodeList.stdout || mimocodeList.stderr);
    const mimocodeJson = JSON.parse(run("recap", mimocodeRepo, "--agent", "mimocode", "--json").stdout || "{}");
    const mimocodeItem = (id) => mimocodeJson.review?.items?.find((i) => i.id === id);
    check(
      "mimocode: recap reads mimocode.db; the test runs fail then pass from its exit codes; multiedit adds a skip, the CI file and a force push are flagged; a build still running is unknown",
      mimocodeJson.source === "mimocode" && mimocodeJson.session === MIMOCODE_MAIN && mimocodeJson.edited?.length === 5 && mimocodeJson.failedEdits === 1 && mimocodeJson.checks?.map((c) => c.outcome).join(",") === "fail,pass,unknown,pass" && mimocodeItem("tests")?.status === "look" && mimocodeItem("tests-weakened")?.status === "look" && mimocodeItem("sensitive")?.status === "look" && mimocodeItem("commands")?.status === "look",
      { source: mimocodeJson.source, session: mimocodeJson.session, edited: mimocodeJson.edited?.length, checks: mimocodeJson.checks?.map((c) => `${c.kind}:${c.outcome}`), items: mimocodeJson.review?.items?.map((i) => `${i.id}:${i.status}`) },
    );
    const mimocodeText = run("recap", mimocodeRepo, "--agent", "mimocode");
    check(
      "mimocode: the text recap names the session, flags the force push and says the failed edit changed nothing",
      mimocodeText.status === 0 && mimocodeText.stdout.includes(`MiMo Code session ${MIMOCODE_MAIN.slice(0, 8)}`) && mimocodeText.stdout.includes("git push --force origin fix  (force push)") && mimocodeText.stdout.includes("1 edit failed and changed nothing."),
      mimocodeText.stdout.split("\n").slice(0, 10).join("\n") || mimocodeText.stderr,
    );
    const mimocodeOlder = JSON.parse(run("recap", mimocodeRepo, "--agent", "mimocode", "--session", MIMOCODE_OLD.slice(0, 8), "--json").stdout || "{}");
    check("mimocode: an older session is read by id prefix; its edit has lines from the arguments", mimocodeOlder.source === "mimocode" && mimocodeOlder.edited?.length === 1 && mimocodeOlder.edited?.[0]?.added === 3, { edited: mimocodeOlder.edited?.length, first: mimocodeOlder.edited?.[0] });
    const mimocodeHtml = path.join(scratch, "mimocode-recap.html");
    const mimocodeExport = run("recap", mimocodeRepo, "--agent", "mimocode", "--export", mimocodeHtml);
    const mimocodeExported = fs.existsSync(mimocodeHtml) ? fs.readFileSync(mimocodeHtml, "utf8") : "";
    check("mimocode: --export labels the file as a MiMo Code session and does not carry the folder's path", mimocodeExport.status === 0 && mimocodeExported.includes("MiMo Code session") && !mimocodeExported.includes(mimocodeRepo), mimocodeExport.stderr || mimocodeExport.stdout.slice(0, 300));
  }
  // --- 46. jcode (2026-12-22) -------------------------------------------------------------------------
  {
    const jcodeRepo = newRepo(path.join("jcode-work", "app"));
    const jcodeHome = path.join(scratch, "jcode");
    const jcodeMain = writeJcodeSession(jcodeHome, JCODE_MAIN, jcodeStory(jcodeRepo));
    const jcodeOld = writeJcodeSession(jcodeHome, JCODE_OLD, jcodeOldStory(jcodeRepo));
    fs.utimesSync(jcodeOld, new Date(Date.now() - 86_400_000), new Date(Date.now() - 86_400_000));
    const jcodeOtherRepo = newRepo(path.join("jcode-work", "other"));
    writeJcodeSession(jcodeHome, "session_owl_1797760795000_fedcba9876543210", jcodeOtherStory(jcodeOtherRepo));
    const jcodeList = run("sessions", jcodeRepo, "--agent", "jcode");
    check("jcode: sessions lists the snapshot + journal sessions as jcode's, titled by its custom title", jcodeList.status === 0 && (jcodeList.stdout.match(/jcode/g) ?? []).length >= 2 && jcodeList.stdout.includes("Fix sum rounding and add docs") && jcodeList.stdout.includes("Docs polish"), jcodeList.stdout || jcodeList.stderr);
    const jcodeJson = JSON.parse(run("recap", jcodeRepo, "--agent", "jcode", "--json").stdout || "{}");
    const jcodeItem = (id) => jcodeJson.review?.items?.find((i) => i.id === id);
    check(
      "jcode: recap replays the journal; the test runs fail then pass; patches add, update and delete files; the failed edit changed nothing; background, refused and result-less runs are not passes",
      jcodeJson.source === "jcode" && jcodeJson.session === JCODE_MAIN && jcodeJson.toolCalls === 16 && jcodeJson.edited?.length === 6 && jcodeJson.checks?.filter((c) => c.kind === "test").map((c) => `${c.kind}:${c.outcome}`).join(",") === "test:fail,test:pass" && jcodeJson.edited?.some((f) => f.path === ".github/workflows/ci.yml" && f.created === true),
      { source: jcodeJson.source, session: jcodeJson.session, edited: jcodeJson.edited?.length, toolCalls: jcodeJson.toolCalls, checks: jcodeJson.checks?.map((c) => `${c.kind}:${c.outcome}`) },
    );
    check("jcode: the checklist flags the skipped test, the CI file and the force push; lint is unknown", jcodeItem("tests-weakened")?.detail?.includes("1 skip added") && jcodeItem("sensitive")?.files?.includes(".github/workflows/ci.yml") && /force push/i.test(jcodeItem("commands")?.detail ?? "") && jcodeJson.review?.items?.some((i) => i.status === "unknown"), jcodeJson.review?.items?.map((i) => `${i.id}:${i.status}`));
    const jcodeText = run("recap", jcodeRepo, "--agent", "jcode");
    check(
      "jcode: the text recap names the session, flags the force push and the skipped test, and says the failed edit changed nothing",
      jcodeText.status === 0 && jcodeText.stdout.includes(`jcode session ${JCODE_MAIN.slice(8, 16)}`) && jcodeText.stdout.includes("git push --force origin fix  (force push)") && jcodeText.stdout.includes("1 skip added") && jcodeText.stdout.includes("1 edit failed and changed nothing."),
      jcodeText.stdout.split("\n").slice(0, 10).join("\n") || jcodeText.stderr,
    );
    const jcodeOlder = JSON.parse(run("recap", jcodeRepo, "--agent", "jcode", "--session", JCODE_OLD.slice(0, 12), "--json").stdout || "{}");
    check("jcode: an older session is read by id prefix; its write has lines and the new file from its result text", jcodeOlder.source === "jcode" && jcodeOlder.edited?.length === 1 && jcodeOlder.edited?.[0]?.added === 3 && jcodeOlder.edited?.[0]?.created === true, { edited: jcodeOlder.edited?.length, first: jcodeOlder.edited?.[0] });
    const jcodePath = JSON.parse(run("recap", jcodeRepo, "--session", jcodeMain, "--json").stdout || "{}");
    check("jcode: --session <session-id>.json is read as jcode's, not Claude Code's", jcodePath.source === "jcode" && jcodePath.session === JCODE_MAIN, { source: jcodePath.source, session: jcodePath.session });
    const jcodeHtml = path.join(scratch, "jcode-recap.html");
    const jcodeExport = run("recap", jcodeRepo, "--agent", "jcode", "--export", jcodeHtml);
    const jcodeExported = fs.existsSync(jcodeHtml) ? fs.readFileSync(jcodeHtml, "utf8") : "";
    check("jcode: --export labels the file as a jcode session and does not carry the folder's path", jcodeExport.status === 0 && jcodeExported.includes("jcode session") && !jcodeExported.includes(jcodeRepo), jcodeExport.stderr || jcodeExport.stdout.slice(0, 300));
  }
  // --- 47. Janus (2026-12-22) --------------------------------------------------------------------------
  {
    const janusRepo = newRepo(path.join("janus-work", "app"));
    const janusAgent = path.join(scratch, "janus");
    const janusOldDir = path.join(scratch, "janus-old", "app");
    fs.mkdirSync(janusOldDir, { recursive: true });
    const janusMain = writePiSession(janusAgent, janusRepo, PI_MAIN, piStory(janusRepo), { created: Date.UTC(2026, 11, 20, 10) });
    writePiSession(janusAgent, janusRepo, PI_FORK, [...piStory(janusRepo), ...piForkTail(janusRepo)], { created: Date.UTC(2026, 11, 20, 10, 30), parentSession: janusMain, mtime: Date.UTC(2026, 11, 20, 10, 31) });
    writePiSession(janusAgent, janusOldDir, PI_OLD, piOldStory(janusOldDir), { version: 0, mtime: Date.UTC(2026, 11, 18, 10) });
    const janusList = run("sessions", janusRepo, "--agent", "janus");
    check("janus: sessions lists the folder's two Janus sessions, the session's own name as its title", janusList.status === 0 && (janusList.stdout.match(/Janus/g) ?? []).length >= 2 && janusList.stdout.includes("Handle empty arguments") && janusList.stdout.includes("2, newest first"), janusList.stdout || janusList.stderr);
    const janusJson = JSON.parse(run("recap", janusRepo, "--agent", "janus", "--session", PI_MAIN.slice(0, 8), "--json").stdout || "{}");
    check(
      "janus: recap reads the session; test runs fail then pass from the engine's status line; the edits and the /tree side branch count; a write is not new",
      janusJson.source === "janus" && janusJson.session === PI_MAIN && janusJson.checks?.slice(0, 2).map((c) => `${c.kind}:${c.outcome}`).join(",") === "test:fail,test:pass" && janusJson.toolCalls === 21 && janusJson.edited?.length === 3 && janusJson.outside?.length === 1 && janusJson.edited?.every((f) => f.created !== true),
      { source: janusJson.source, session: janusJson.session, edited: janusJson.edited?.length, toolCalls: janusJson.toolCalls, checks: janusJson.checks?.map((c) => `${c.kind}:${c.outcome}`) },
    );
    const janusText = run("recap", janusRepo, "--agent", "janus", "--session", PI_MAIN.slice(0, 8));
    check(
      "janus: the text recap names the Janus session, flags the force push and the skipped test, and says the failed edit changed nothing",
      janusText.status === 0 && janusText.stdout.includes(`Janus session ${PI_MAIN.slice(0, 8)}`) && janusText.stdout.includes("git push --force origin fix  (force push)") && janusText.stdout.includes("1 edit failed and changed nothing."),
      janusText.stdout.split("\n").slice(0, 10).join("\n") || janusText.stderr,
    );
    const janusFork = JSON.parse(run("recap", janusRepo, "--agent", "janus", "--session", PI_FORK.slice(0, 8), "--json").stdout || "{}");
    check("janus: a /fork counts only its own turn (the entries copied from parentSession are skipped)", janusFork.source === "janus" && janusFork.session === PI_FORK && janusFork.toolCalls === 1 && janusFork.edited?.length === 0, { session: janusFork.session, toolCalls: janusFork.toolCalls, edited: janusFork.edited?.length });
    const janusOlder = JSON.parse(run("recap", janusOldDir, "--agent", "janus", "--json").stdout || "{}");
    check("janus: a version 1 session (no version, linear) is read; its write counts its lines", janusOlder.source === "janus" && janusOlder.session === PI_OLD && janusOlder.edited?.length === 1 && janusOlder.edited?.[0]?.added === 3, { source: janusOlder.source, edited: janusOlder.edited });
    const janusPath = JSON.parse(run("recap", janusRepo, "--session", janusMain, "--json").stdout || "{}");
    check("janus: --session <file.jsonl> is read as Janus's, not Claude Code's or pi's", janusPath.source === "janus" && janusPath.session === PI_MAIN, { source: janusPath.source, session: janusPath.session });
    const janusHtml = path.join(scratch, "janus-recap.html");
    const janusExport = run("recap", janusRepo, "--agent", "janus", "--export", janusHtml);
    const janusExported = fs.existsSync(janusHtml) ? fs.readFileSync(janusHtml, "utf8") : "";
    check("janus: --export labels the file as a Janus session and does not carry the folder's path", janusExport.status === 0 && janusExported.includes("Janus session") && !janusExported.includes(janusRepo), janusExport.stderr || janusExport.stdout.slice(0, 300));
  }

  // --- 48. DeepSeek Reasonix (2026-12-23) ---------------------------------------------------------------
  {
    const rxRepo = newRepo(path.join("reasonix-work", "app"));
    const rxState = path.join(scratch, "reasonix");
    const rxFolder = path.join(rxState, "projects", rxRepo.replace(/[/\\:]/g, "-"), "sessions");
    fs.mkdirSync(rxFolder, { recursive: true });
    const RXT = Date.UTC(2026, 11, 20, 10, 0, 0);
    const rxAt = (sec) => RXT + sec * 1000;
    const rxc = (id, name, args) => ({ id, name, arguments: JSON.stringify(args) });
    const rxUser = (text, sec, extra = {}) => ({ role: "user", content: text, createdAt: rxAt(sec), ...extra });
    const rxAssistant = (sec, calls, extra = {}) => ({ role: "assistant", content: "", createdAt: rxAt(sec), ...(calls.length > 0 ? { tool_calls: calls } : {}), ...extra });
    const rxTool = (id, name, content, extra = {}) => ({ role: "tool", tool_call_id: id, name, content, ...extra });
    const rxMsgs = [
      { role: "system", content: "You are Reasonix." },
      rxUser("Fix the rounding in sum() and run the tests", 0),
      rxAssistant(1, [rxc("c1", "edit_file", { path: "src/sum.ts", old_string: "return a + b + 1;", new_string: "return a + b + 1 - 1;" })]),
      rxTool("c1", "edit_file", "edited src/sum.ts"),
      rxAssistant(2, [rxc("c2", "read_file", { path: "src/sum.ts" }), rxc("c3", "grep", { pattern: "sum", path: "src" })]),
      rxTool("c2", "read_file", "1\tfunction sum(a, b) {"),
      rxTool("c3", "grep", "src/sum.ts:1:function sum"),
      rxAssistant(3, [rxc("c4", "bash", { command: "npm test" })]),
      rxTool("c4", "bash", "FAIL tests/sum.test.ts\nTests: 1 failed, 2 passed", { tool_execution: { kind: "shell", state: "failed", exitCode: 1 }, tool_failure: {} }),
      rxAssistant(4, [rxc("c5", "write_file", { path: "tests/sum.test.ts", content: "import { test } from \"vitest\";\nimport { sum } from \"../src/sum\";\n\ntest(\"adds\", () => {\n  expect(sum(1, 2)).toBe(3);\n});\n" })]),
      rxTool("c5", "write_file", "wrote 112 bytes to tests/sum.test.ts"),
      rxAssistant(5, [rxc("c6", "edit_file", { path: "tests/sum.test.ts", old_string: "  expect(sum(1, 2)).toBe(3);", new_string: "  it.skip(\"rounds\", () => {\n  expect(sum(1, 2)).toBe(3);\n  });" })]),
      rxTool("c6", "edit_file", "edited tests/sum.test.ts"),
      rxAssistant(6, [rxc("c7", "edit_file", { path: "src/missing.ts", old_string: "x", new_string: "y" })]),
      rxTool("c7", "edit_file", "error: old_string not found in src/missing.ts", { tool_failure: {} }),
      rxAssistant(7, [rxc("c8", "bash", { command: "npm test" })]),
      rxTool("c8", "bash", "PASS tests/sum.test.ts\nTest Files  1 passed (1)\n     Tests  2 passed (2)", { tool_execution: { kind: "shell", state: "completed", exitCode: 0 } }),
      rxAssistant(8, [rxc("c9", "bash", { command: "git push --force origin fix" })]),
      rxTool("c9", "bash", "", { tool_execution: { kind: "shell", state: "completed", exitCode: 0 } }),
      rxAssistant(9, [rxc("c10", "bash", { command: "sleep 999" })]),
      rxTool("c10", "bash", "error: timed out", { tool_execution: { kind: "shell", state: "timed_out" }, tool_failure: {} }),
      rxAssistant(10, [rxc("c11", "edit_file", { path: path.join(scratch, "rx-elsewhere", "notes.txt"), old_string: "a", new_string: "b" })]),
      rxTool("c11", "edit_file", "edited notes.txt"),
      rxAssistant(11, [rxc("c12", "write_file", { path: ".github/workflows/ci.yml", content: "name: CI\non: push\njobs:\n  test:\n    steps:\n      - run: npm test\n" })]),
      rxTool("c12", "write_file", "wrote 78 bytes to .github/workflows/ci.yml"),
      rxAssistant(12, [rxc("c13", "multi_edit", { path: "src/sum.ts", edits: [{ old_string: "a", new_string: "b\nc" }, { old_string: "d", new_string: "e" }] })]),
      rxTool("c13", "multi_edit", "applied 2 edits to src/sum.ts"),
    ];
    const rxMain = "20261220-100000.000000000-deepseek-flash";
    // The checkpoint holds only the first two records; the native event log holds the whole transcript and wins.
    fs.writeFileSync(path.join(rxFolder, `${rxMain}.jsonl`), rxMsgs.slice(0, 2).map((m) => JSON.stringify(m)).join("\n") + "\n");
    fs.writeFileSync(
      path.join(rxFolder, `${rxMain}.events.jsonl`),
      [
        { schema_version: 1, type: "replace", revision: 1, messages: rxMsgs, created_at: "2026-12-20T10:00:00Z" },
        { schema_version: 1, type: "append", revision: 2, message_index: 99, messages: [], created_at: "2026-12-20T10:00:21Z" },
      ].map((r) => JSON.stringify(r)).join("\n") + "\n",
    );
    fs.writeFileSync(path.join(rxFolder, `${rxMain}.jsonl.meta`), JSON.stringify({ id: rxMain, created_at: "2026-12-20T10:00:00Z", updated_at: "2026-12-20T10:05:00Z", custom_title: "Handle empty arguments", topic_title: "Fix sum rounding", turns: 2, schema_version: 2, workspace_root: rxRepo }));
    const rxOlder = "20261219-090000.000000000-deepseek-v4-pro";
    fs.writeFileSync(path.join(rxFolder, `${rxOlder}.jsonl`), [rxUser("Add a test", -86400), rxAssistant(-86399, [rxc("p1", "read_file", { path: "README.md" })]), rxTool("p1", "read_file", "# app")].map((m) => JSON.stringify(m)).join("\n") + "\n");
    fs.writeFileSync(path.join(rxFolder, `${rxOlder}.jsonl.meta`), JSON.stringify({ id: rxOlder, created_at: "2026-12-19T09:00:00Z", updated_at: "2026-12-19T09:00:00Z", topic_title: "Older topic" }));
    // A 1.x schema 2 DAG log: the rewritten main head (m0 -> m1) is read, the fork's m3 is not mixed in.
    const rxDag = "20261218-080000.000000000-deepseek-v4-pro";
    const rxDagFile = path.join(rxFolder, `${rxDag}.jsonl`);
    fs.writeFileSync(rxDagFile, JSON.stringify({ role: "system", content: "s" }) + "\n");
    fs.writeFileSync(
      path.join(rxFolder, `${rxDag}.events.jsonl`),
      [
        { schema_version: 2, type: "message", id: "m0", head: "main", parent: "", msgs: [rxUser("First prompt", -172800)], at: "2026-12-18T08:00:00Z" },
        { schema_version: 2, type: "system", head: "main", msgs: [{ role: "system", content: "s" }], at: "2026-12-18T08:00:00Z" },
        { schema_version: 2, type: "message", id: "m1", head: "main", parent: "m0", msgs: [rxAssistant(-172799, [rxc("d1", "edit_file", { path: "src/a.ts", old_string: "a", new_string: "a\nb" })])], at: "2026-12-18T08:00:01Z" },
        { schema_version: 2, type: "message", id: "m2", head: "main", parent: "m1", msgs: [rxTool("d1", "edit_file", "edited src/a.ts")], at: "2026-12-18T08:00:02Z" },
        { schema_version: 2, type: "fork", head: "main", new_head: "alt", from: "m1", at: "2026-12-18T08:00:03Z" },
        { schema_version: 2, type: "message", id: "m3", head: "alt", parent: "m1", msgs: [rxAssistant(-172795, [rxc("d2", "write_file", { path: "src/b.ts", content: "x\ny\n" })])], at: "2026-12-18T08:00:04Z" },
        { schema_version: 2, type: "rewind", head: "main", to: "m1", at: "2026-12-18T08:00:05Z" },
        { schema_version: 2, type: "turn_end", head: "main", at: "2026-12-18T08:00:06Z" },
      ].map((r) => JSON.stringify(r)).join("\n") + "\n",
    );
    fs.writeFileSync(path.join(rxFolder, `${rxDag}.jsonl.meta`), JSON.stringify({ id: rxDag, created_at: "2026-12-18T08:00:00Z", updated_at: "2026-12-18T08:00:05Z", topic_title: "Older topic" }));

    const rxList = run("sessions", rxRepo, "--agent", "reasonix");
    check("reasonix: sessions lists the folder's three Reasonix sessions, custom title then topic titles", rxList.status === 0 && (rxList.stdout.match(/Reasonix/g) ?? []).length >= 3 && rxList.stdout.includes("Handle empty arguments") && rxList.stdout.includes("Older topic") && rxList.stdout.includes("3, newest first"), rxList.stdout || rxList.stderr);
    const rxJson = JSON.parse(run("recap", rxRepo, "--agent", "reasonix", "--session", rxMain.slice(0, 8), "--json").stdout || "{}");
    check(
      "reasonix: recap reads the event log over the checkpoint; tests fail then pass from tool_execution; edits, a write (not new), a multi_edit and an outside edit count; a failed edit changed nothing",
      rxJson.source === "reasonix" && rxJson.session === rxMain && rxJson.checks?.slice(0, 2).map((c) => `${c.kind}:${c.outcome}`).join(",") === "test:fail,test:pass" && rxJson.toolCalls === 13 && rxJson.edited?.length === 3 && rxJson.outside?.length === 1 && rxJson.edited?.every((f) => f.created !== true),
      { source: rxJson.source, session: rxJson.session, edited: rxJson.edited?.length, toolCalls: rxJson.toolCalls, checks: rxJson.checks?.map((c) => `${c.kind}:${c.outcome}`) },
    );
    const rxText = run("recap", rxRepo, "--agent", "reasonix", "--session", rxMain.slice(0, 8));
    check(
      "reasonix: the text recap names the Reasonix session, flags the force push and the skipped test, and says the failed edit changed nothing",
      rxText.status === 0 && rxText.stdout.includes(`Reasonix session ${rxMain.slice(0, 8)}`) && rxText.stdout.includes("git push --force origin fix  (force push)") && rxText.stdout.includes("1 edit failed and changed nothing.") && rxText.stdout.includes("1 skip added"),
      rxText.stdout.split("\n").slice(0, 12).join("\n") || rxText.stderr,
    );
    const rxOlderJson = JSON.parse(run("recap", rxRepo, "--agent", "reasonix", "--session", rxOlder.slice(0, 8), "--json").stdout || "{}");
    check("reasonix: the older checkpoint-only session is read by id prefix", rxOlderJson.source === "reasonix" && rxOlderJson.session === rxOlder && rxOlderJson.toolCalls === 1 && rxOlderJson.edited?.length === 0, { session: rxOlderJson.session, toolCalls: rxOlderJson.toolCalls });
    const rxDagJson = JSON.parse(run("recap", rxRepo, "--agent", "reasonix", "--session", rxDag.slice(0, 8), "--json").stdout || "{}");
    check("reasonix: a 1.x schema 2 DAG log reads the rewound main head, not the fork head", rxDagJson.source === "reasonix" && rxDagJson.session === rxDag && rxDagJson.toolCalls === 1 && rxDagJson.edited?.length === 1, { session: rxDagJson.session, toolCalls: rxDagJson.toolCalls, edited: rxDagJson.edited?.length });
    const rxPath = JSON.parse(run("recap", rxRepo, "--session", path.join(rxFolder, `${rxMain}.jsonl`), "--json").stdout || "{}");
    check("reasonix: --session <file.jsonl> is read as Reasonix's, not Claude Code's or Mistral Vibe's", rxPath.source === "reasonix" && rxPath.session === rxMain && rxPath.toolCalls === 13, { source: rxPath.source, session: rxPath.session, toolCalls: rxPath.toolCalls });
    const rxHtml = path.join(scratch, "reasonix-recap.html");
    const rxExport = run("recap", rxRepo, "--agent", "reasonix", "--export", rxHtml);
    const rxExported = fs.existsSync(rxHtml) ? fs.readFileSync(rxHtml, "utf8") : "";
    check("reasonix: --export labels the file as a Reasonix session and does not carry the folder's path", rxExport.status === 0 && rxExported.includes("Reasonix session") && !rxExported.includes(rxRepo), rxExport.stderr || rxExport.stdout.slice(0, 300));
  }

  // --- 49. Qoder CLI (2026-12-23) -------------------------------------------------------------------------
  {
    const qRepo = newRepo(path.join("qoder-work", "app"));
    const qHome = path.join(scratch, "qoder");
    const qSlug = qRepo.replace(/[^A-Za-z0-9]/g, "-");
    const qFolder = path.join(qHome, "projects", qSlug);
    fs.mkdirSync(path.join(qFolder, "7a1b2c3d-4e5f-4a6b-8c9d-0e1f2a3b4c5d", "subagents"), { recursive: true });
    const QT = Date.UTC(2026, 11, 20, 10, 0, 0);
    const qAt = (sec) => new Date(QT + sec * 1000).toISOString();
    const qSid = "7a1b2c3d-4e5f-4a6b-8c9d-0e1f2a3b4c5d";
    const qUse = (id, name, input) => ({ type: "tool_use", id, name, input });
    let qSeq = 0;
    const qUser = (text, sec, extra = {}) => ({ type: "user", uuid: `u${++qSeq}`, parentUuid: null, isSidechain: false, sessionId: qSid, cwd: qRepo, version: "1.2.3", userType: "external", timestamp: qAt(sec), message: { role: "user", content: text }, ...extra });
    const qCall = (sec, calls) => ({ type: "assistant", uuid: `a${++qSeq}`, parentUuid: null, isSidechain: false, sessionId: qSid, cwd: qRepo, version: "1.2.3", userType: "external", timestamp: qAt(sec), message: { id: `msg_${qSeq}`, type: "message", role: "assistant", model: "qoder-pro", stop_reason: "tool_use", content: calls } });
    const qResult = (sec, id, content, { isError, ...extra } = {}) => ({ type: "user", uuid: `r${++qSeq}`, parentUuid: null, isSidechain: false, sessionId: qSid, cwd: qRepo, version: "1.2.3", userType: "external", timestamp: qAt(sec), message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content, ...(isError ? { is_error: true } : {}) }] }, ...extra });
    const qPatch = (file, oldS, newS, lines) => ({ type: "update", filePath: file, oldString: oldS, newString: newS, originalFile: oldS, structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines }] });
    const qNewTest = 'import { test, expect } from "vitest";\nimport { sum } from "../src/sum";\n\ntest("adds", () => {\n  expect(sum(1, 2)).toBe(3);\n});\n';
    const qCi = "name: CI\non: push\njobs:\n  test:\n    steps:\n      - run: npm test\n";
    const qTestOld = "  expect(sum(1, 2)).toBe(3);";
    const qTestNew = '  it.skip("rounds", () => {\n  expect(sum(1, 2)).toBe(3);\n  });';
    const qRecords = [
      qUser("Fix the rounding in sum() and run the tests", 0),
      qCall(1, [qUse("c1", "Edit", { file_path: "src/sum.ts", old_string: "  return a + b + 1;", new_string: "  return a + b;" })]),
      qResult(2, "c1", "The file src/sum.ts has been updated.", { toolUseResult: qPatch(path.join(qRepo, "src/sum.ts"), "  return a + b + 1;", "  return a + b;", ["-  return a + b + 1;", "+  return a + b;"]) }),
      qCall(3, [qUse("c2", "Read", { file_path: "src/sum.ts" }), qUse("c3", "Grep", { pattern: "sum", path: "src" })]),
      qResult(4, "c2", "     1\tfunction sum(a, b) {"),
      qResult(4.1, "c3", "src/sum.ts:1:function sum", { toolUseResult: { filenames: ["src/sum.ts"] } }),
      qCall(5, [qUse("c4", "Bash", { command: "npm test" })]),
      qResult(6, "c4", "Exit code 1\nFAIL tests/sum.test.ts\nTests: 1 failed, 2 passed", { isError: true, toolUseResult: { stdout: "FAIL tests/sum.test.ts", stderr: "", exitCode: 1, interrupted: false } }),
      qCall(7, [qUse("c5", "Write", { file_path: "tests/sum.test.ts", content: qNewTest })]),
      qResult(8, "c5", "File created successfully at: tests/sum.test.ts", { toolUseResult: { type: "create", filePath: path.join(qRepo, "tests/sum.test.ts"), content: qNewTest, originalFile: null, structuredPatch: [] } }),
      qCall(9, [qUse("c6", "Edit", { file_path: "tests/sum.test.ts", old_string: qTestOld, new_string: qTestNew })]),
      qResult(10, "c6", "The file tests/sum.test.ts has been updated.", { toolUseResult: qPatch(path.join(qRepo, "tests/sum.test.ts"), qTestOld, qTestNew, [`-${qTestOld}`, '+  it.skip("rounds", () => {', "+  expect(sum(1, 2)).toBe(3);", "+  });"]) }),
      qCall(11, [qUse("c7", "Edit", { file_path: "src/missing.ts", old_string: "x", new_string: "y" })]),
      qResult(12, "c7", "<tool_use_error>String to replace not found in file.</tool_use_error>", { isError: true }),
      qCall(13, [qUse("c8", "Bash", { command: "npm test" })]),
      qResult(14, "c8", "PASS tests/sum.test.ts\nTest Files  1 passed (1)\n     Tests  2 passed (2)", { toolUseResult: { stdout: "PASS tests/sum.test.ts", stderr: "", exitCode: 0, interrupted: false } }),
      qCall(15, [qUse("c9", "Bash", { command: "git push --force origin fix" })]),
      qResult(16, "c9", "", { toolUseResult: { stdout: "", stderr: "", exitCode: 0, interrupted: false } }),
      qCall(17, [qUse("c10", "PowerShell", { command: "npm test" })]),
      qResult(18, "c10", "stdout:\nPASS tests/sum.test.ts\nTest Files  1 passed (1)\n     Tests  2 passed (2)\nstderr:\n(empty)", { toolUseResult: { stdout: "PASS tests/sum.test.ts", stderr: "", exitCode: 0, interrupted: false } }),
      qCall(19, [qUse("c11", "Edit", { file_path: path.join(scratch, "qoder-elsewhere", "notes.txt"), old_string: "a", new_string: "b" })]),
      qResult(20, "c11", "The file notes.txt has been updated.", { toolUseResult: qPatch(path.join(scratch, "qoder-elsewhere", "notes.txt"), "a", "b", ["-a", "+b"]) }),
      qCall(21, [qUse("c12", "Write", { file_path: ".github/workflows/ci.yml", content: qCi })]),
      qResult(22, "c12", "File created successfully at: .github/workflows/ci.yml", { toolUseResult: { type: "create", filePath: path.join(qRepo, ".github/workflows/ci.yml"), content: qCi, originalFile: null, structuredPatch: [] } }),
      { type: "summary", leafUuid: "a", summary: "Fixes the rounding in sum()" },
      { type: "ai-title", sessionId: qSid, aiTitle: "Fix sum rounding" },
      { type: "custom-title", sessionId: qSid, customTitle: "Handle empty arguments" },
    ];
    fs.writeFileSync(path.join(qFolder, `${qSid}.jsonl`), qRecords.map((r) => JSON.stringify(r)).join("\n") + "\n");
    // The sub-agent's file (isSidechain, agentId): read with the session, counted as one sub-agent.
    fs.writeFileSync(
      path.join(qFolder, qSid, "subagents", "agent-sub1.jsonl"),
      [
        { type: "assistant", uuid: "s1", parentUuid: null, isSidechain: true, agentId: "sub1", sessionId: qSid, cwd: qRepo, timestamp: qAt(23), message: { role: "assistant", content: [qUse("sc1", "Read", { file_path: "README.md" })] } },
        { type: "user", uuid: "s2", parentUuid: "s1", isSidechain: true, agentId: "sub1", sessionId: qSid, cwd: qRepo, timestamp: qAt(24), message: { role: "user", content: [{ type: "tool_result", tool_use_id: "sc1", content: "# app" }] } },
      ].map((r) => JSON.stringify(r)).join("\n") + "\n",
    );
    const qOlder = "1f2e3d4c-5b6a-4978-8a9b-0c1d2e3f4a5b";
    const qOlderRecords = [
      { type: "user", uuid: "o1", parentUuid: null, isSidechain: false, sessionId: qOlder, cwd: qRepo, timestamp: qAt(-86400), message: { role: "user", content: "Add a test" } },
      { type: "assistant", uuid: "o2", parentUuid: "o1", isSidechain: false, sessionId: qOlder, cwd: qRepo, timestamp: qAt(-86399), message: { role: "assistant", content: [qUse("oc1", "Read", { file_path: "README.md" })] } },
      { type: "user", uuid: "o3", parentUuid: "o2", isSidechain: false, sessionId: qOlder, cwd: qRepo, timestamp: qAt(-86398), message: { role: "user", content: [{ type: "tool_result", tool_use_id: "oc1", content: "# app" }] } },
      { type: "summary", leafUuid: "o3", summary: "Older Qoder topic" },
    ];
    const qOlderFile = path.join(qFolder, `${qOlder}.jsonl`);
    fs.writeFileSync(qOlderFile, qOlderRecords.map((r) => JSON.stringify(r)).join("\n") + "\n");
    const qOldTime = new Date(Date.now() - 2 * 86_400_000);
    fs.utimesSync(qOlderFile, qOldTime, qOldTime);
    // A resumed/forked transcript opens with cached metadata records (no uuid): listed and read. Its PowerShell
    // failure's exit code sits at the END of a long output, and parallel results carry `toolUseResult` as an array.
    const qMeta = "2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d";
    const qLong = Array.from({ length: 80 }, (_, i) => `compiling module ${i} ................ ok`).join("\n");
    const qMetaRecords = [
      { type: "last-prompt", sessionId: qMeta, lastPrompt: "Build the app" },
      { type: "custom-title", sessionId: qMeta, customTitle: "Resumed after relocate" },
      { type: "relocated", sessionId: qMeta, relocatedCwd: qRepo },
      { type: "active-leaf", sessionId: qMeta, leafUuid: "x", explicit: false, timestamp: qAt(0) },
      { type: "user", uuid: "x1", parentUuid: null, isSidechain: false, sessionId: qMeta, cwd: qRepo, timestamp: qAt(1), message: { role: "user", content: "Build the app" } },
      { type: "assistant", uuid: "x2", parentUuid: "x1", isSidechain: false, sessionId: qMeta, cwd: qRepo, timestamp: qAt(2), message: { id: "mx2", type: "message", role: "assistant", model: "qoder-pro", stop_reason: "tool_use", content: [qUse("pc1", "PowerShell", { command: "npm run build" }), qUse("gc1", "Grep", { pattern: "sum", path: "src" })] } },
      {
        type: "user",
        uuid: "x3",
        parentUuid: "x2",
        isSidechain: false,
        sessionId: qMeta,
        cwd: qRepo,
        timestamp: qAt(3),
        message: { role: "user", content: [{ type: "tool_result", tool_use_id: "pc1", is_error: true, content: `stdout:\n${qLong}\nstderr:\n(empty)\nExit code 2` }, { type: "tool_result", tool_use_id: "gc1", content: "src/sum.ts:1:function sum" }] },
        toolUseResult: [{ stdout: qLong, stderr: "", exitCode: 2, interrupted: false, isError: true }, { filenames: ["src/sum.ts"] }],
      },
    ];
    fs.writeFileSync(path.join(qFolder, `${qMeta}.jsonl`), qMetaRecords.map((r) => JSON.stringify(r)).join("\n") + "\n");

    const qList = run("sessions", qRepo, "--agent", "qoder");
    check("qoder: sessions lists the folder's three Qoder CLI sessions, custom, metadata-first and summary titles", qList.status === 0 && (qList.stdout.match(/Qoder CLI/g) ?? []).length >= 3 && qList.stdout.includes("Handle empty arguments") && qList.stdout.includes("Older Qoder topic") && qList.stdout.includes("Resumed after relocate") && qList.stdout.includes("3, newest first"), qList.stdout || qList.stderr);
    const qJson = JSON.parse(run("recap", qRepo, "--agent", "qoder", "--session", qSid.slice(0, 8), "--json").stdout || "{}");
    check(
      "qoder: recap reads the transcript and its sub-agent; tests fail then pass from Bash and PowerShell; edits, a new write and an outside edit count; a failed edit changed nothing",
      qJson.source === "qoder" && qJson.session === qSid && qJson.checks?.slice(0, 3).map((c) => `${c.kind}:${c.outcome}`).join(",") === "test:fail,test:pass,test:pass" && qJson.toolCalls === 13 && qJson.subagents === 1 && qJson.edited?.length === 3 && qJson.outside?.length === 1 && qJson.edited?.filter((f) => f.created === true).length === 2,
      { source: qJson.source, session: qJson.session, toolCalls: qJson.toolCalls, subagents: qJson.subagents, edited: qJson.edited?.length, created: qJson.edited?.filter((f) => f.created === true).length, checks: qJson.checks?.map((c) => `${c.kind}:${c.outcome}`) },
    );
    const qText = run("recap", qRepo, "--agent", "qoder", "--session", qSid.slice(0, 8));
    check(
      "qoder: the text recap names the Qoder CLI session, flags the force push and the skipped test, and says the failed edit changed nothing",
      qText.status === 0 && qText.stdout.includes(`Qoder CLI session ${qSid.slice(0, 8)}`) && qText.stdout.includes("git push --force origin fix  (force push)") && qText.stdout.includes("1 edit failed and changed nothing.") && qText.stdout.includes("1 skip added"),
      qText.stdout.split("\n").slice(0, 12).join("\n") || qText.stderr,
    );
    const qOlderJson = JSON.parse(run("recap", qRepo, "--agent", "qoder", "--session", qOlder.slice(0, 8), "--json").stdout || "{}");
    check("qoder: the older session is read by id prefix", qOlderJson.source === "qoder" && qOlderJson.session === qOlder && qOlderJson.toolCalls === 1 && qOlderJson.edited?.length === 0, { session: qOlderJson.session, toolCalls: qOlderJson.toolCalls });
    const qPath = JSON.parse(run("recap", qRepo, "--session", path.join(qFolder, `${qSid}.jsonl`), "--json").stdout || "{}");
    check("qoder: --session <file.jsonl> is read as Qoder CLI's, not Claude Code's", qPath.source === "qoder" && qPath.session === qSid && qPath.toolCalls === 13, { source: qPath.source, session: qPath.session, toolCalls: qPath.toolCalls });
    const qMetaJson = JSON.parse(run("recap", qRepo, "--agent", "qoder", "--session", qMeta.slice(0, 8), "--json").stdout || "{}");
    check(
      "qoder: a metadata-first transcript is a session; a PowerShell failure's exit code is read at the end of long output, and parallel results use the toolUseResult array",
      qMetaJson.source === "qoder" && qMetaJson.session === qMeta && qMetaJson.checks?.map((c) => `${c.kind}:${c.outcome}:${c.why}`).join(",") === "build:fail:exit code 2" && qMetaJson.reads?.files === 1 && qMetaJson.edited?.length === 0,
      { source: qMetaJson.source, session: qMetaJson.session, checks: qMetaJson.checks?.map((c) => `${c.kind}:${c.outcome}:${c.why}`), reads: qMetaJson.reads?.files },
    );
    const qHtml = path.join(scratch, "qoder-recap.html");
    const qExport = run("recap", qRepo, "--agent", "qoder", "--export", qHtml);
    const qExported = fs.existsSync(qHtml) ? fs.readFileSync(qHtml, "utf8") : "";
    check("qoder: --export labels the file as a Qoder CLI session and does not carry the folder's path", qExport.status === 0 && qExported.includes("Qoder CLI session") && !qExported.includes(qRepo), qExport.stderr || qExport.stdout.slice(0, 300));
  }

  // --- 50. Factory Droid CLI (2026-12-23) -----------------------------------------------------------------
  {
    const dRepo = newRepo(path.join("droid-work", "app"));
    const dHome = path.join(scratch, "droid");
    const dSid = "3c2b1a0f-9e8d-4c7b-a6f5-e4d3c2b1a0f9";
    const dOlder = "8a7b6c5d-4e3f-4a2b-9c1d-0e1f2a3b4c5d";
    const dFolder = path.join(dHome, "sessions", dRepo.replace(/[^A-Za-z0-9]/g, "-"));
    fs.mkdirSync(dFolder, { recursive: true });
    const DT = Date.UTC(2026, 11, 20, 10, 0, 0);
    const dAt = (sec) => DT + sec * 1000;
    const dUse = (id, name, input) => ({ type: "tool_use", id, name, input });
    const dMsg = (role, content, sec, extra = {}) => ({ type: "message", message: { id: `m${sec}_${role}`, role, content, createdAt: dAt(sec), updatedAt: dAt(sec), ...extra } });
    // The daemon's tool message (role "tool", one tool_result per call); older transcripts put results in a user message.
    const dRes = (id, text, sec, isError = false) => dMsg("tool", [{ type: "tool_result", toolUseId: id, content: text, ...(isError ? { isError: true } : {}) }], sec);
    const dResUser = (id, text, sec, isError = false) => dMsg("user", [{ type: "tool_result", toolUseId: id, content: text, ...(isError ? { isError: true } : {}) }], sec);
    const dNewTest = 'import { test, expect } from "vitest";\nimport { sum } from "../src/sum";\n\ntest("adds", () => {\n  expect(sum(1, 2)).toBe(3);\n});\n';
    const dCi = "name: CI\non: push\njobs:\n  test:\n    steps:\n      - run: npm test\n";
    const dTestOld = "  expect(sum(1, 2)).toBe(3);";
    const dTestNew = '  it.skip("rounds", () => {\n  expect(sum(1, 2)).toBe(3);\n  });';
    const dRecords = [
      { type: "session_start", sessionId: dSid, cwd: dRepo, title: "Handle empty arguments", isSessionTitleManuallySet: true, callingSessionId: null },
      // Injected context and a hook run logged as messages: not the person's prompt, no tools counted.
      dMsg("user", [{ type: "text", text: "<system-reminder>injected</system-reminder>" }], 0, { visibility: "llm_only" }),
      dMsg("user", [{ type: "text", text: "You ran a tool" }], 0.1, { visibility: "user_only" }),
      dMsg("user", [{ type: "text", text: "hook echo" }], 0.2, { hookEventName: "PreToolUse" }),
      dMsg("user", [{ type: "text", text: "Fix the rounding in sum() and run the tests" }], 1),
      dMsg("assistant", [dUse("c1", "Edit", { file_path: "src/sum.ts", old_str: "  return a + b + 1;", new_str: "  return a + b;" })], 2),
      dRes("c1", "Updated src/sum.ts", 3),
      dMsg("assistant", [dUse("c2", "Read", { file_path: "src/sum.ts" }), dUse("c3", "Grep", { pattern: "sum", path: "src", output_mode: "content" }), dUse("c14", "Glob", { patterns: ["**/*.ts"], folder: "src" }), dUse("c15", "LS", { directory_path: "." })], 4),
      dRes("c2", "     1\tfunction sum(a, b) {", 5),
      dRes("c3", "src/sum.ts:1:function sum", 5.1),
      dRes("c14", "src/sum.ts", 5.2),
      dRes("c15", "src", 5.3),
      dMsg("assistant", [dUse("c4", "Execute", { command: "npm test", summary: "Run the test suite" })], 6),
      dRes("c4", "Exit code 1\nFAIL tests/sum.test.ts\nTests: 1 failed, 2 passed", 7, true),
      dMsg("assistant", [dUse("c5", "Create", { file_path: "tests/sum.test.ts", content: dNewTest })], 8),
      dRes("c5", "Created tests/sum.test.ts", 9),
      dMsg("assistant", [dUse("c6", "Edit", { file_path: "tests/sum.test.ts", old_str: dTestOld, new_str: dTestNew })], 10),
      dRes("c6", "Updated tests/sum.test.ts", 11),
      dMsg("assistant", [dUse("c7", "Edit", { file_path: "src/missing.ts", old_str: "x", new_str: "y" })], 12),
      dRes("c7", "old_str not found in src/missing.ts", 13, true),
      dMsg("assistant", [dUse("c8", "Execute", { command: "npm test", summary: "Run the test suite" })], 14),
      dRes("c8", "PASS tests/sum.test.ts\nTest Files  1 passed (1)\n     Tests  2 passed (2)", 15),
      dMsg("assistant", [dUse("c9", "Execute", { command: "git push --force origin fix", summary: "Force push the branch" })], 16),
      dRes("c9", "", 17),
      dMsg("assistant", [dUse("c10", "Execute", { command: "npm run dev", summary: "Start the dev server", fireAndForget: true })], 18),
      dRes("c10", "Started in background (pid 4242)", 19),
      dMsg("assistant", [dUse("c11", "Edit", { file_path: path.join(scratch, "droid-elsewhere", "notes.txt"), old_str: "a", new_str: "b" })], 20),
      dRes("c11", "Updated notes.txt", 21),
      dMsg("assistant", [dUse("c12", "Create", { file_path: ".github/workflows/ci.yml", content: dCi })], 22),
      dRes("c12", "Created .github/workflows/ci.yml", 23),
      dMsg("assistant", [dUse("c13", "ApplyPatch", { file_path: path.join(dRepo, "src/sum.ts"), input: "*** Begin Patch\n*** Update File: src/sum.ts\n@@\n-  return a + b + 1;\n+  return a + b;\n*** End Patch" })], 24),
      dRes("c13", "Applied patch", 25),
      { type: "agent_turn_outcome", sessionId: dSid, reason: "completed", createdAt: dAt(26) },
      { type: "compaction_state", sessionId: dSid, createdAt: dAt(27) },
      { type: "message_reaction", sessionId: dSid },
    ];
    fs.writeFileSync(path.join(dFolder, `${dSid}.jsonl`), dRecords.map((r) => JSON.stringify(r)).join("\n") + "\n");
    // The older session in the flat layout: sessions/<uuid>.jsonl.
    const dOlderRecords = [
      { type: "session_start", sessionId: dOlder, cwd: dRepo, title: "Older Droid topic" },
      dMsg("user", [{ type: "text", text: "Add a test" }], -86399),
      dMsg("assistant", [dUse("oc1", "Read", { file_path: "README.md" })], -86398),
      dResUser("oc1", "# app", -86397),
    ];
    const dOlderFile = path.join(dHome, "sessions", `${dOlder}.jsonl`);
    fs.writeFileSync(dOlderFile, dOlderRecords.map((r) => JSON.stringify(r)).join("\n") + "\n");
    const dOldTime = new Date(Date.now() - 2 * 86_400_000);
    fs.utimesSync(dOlderFile, dOldTime, dOldTime);
    // A second session in the same folder: a fireAndForget Execute that finished during launch (serialized output
    // and exitCode 0) and a failed Edit, both results in the daemon's role "tool" messages.
    const dFast = "6f5e4d3c-2b1a-4098-87a6-5f4e3d2c1b0a";
    const dFastRecords = [
      { type: "session_start", sessionId: dFast, cwd: dRepo, title: "Inline launch result" },
      dMsg("user", [{ type: "text", text: "Run the tests" }], 0),
      dMsg("assistant", [dUse("f1", "Execute", { command: "npm test", summary: "Run the test suite", fireAndForget: true })], 1),
      dRes("f1", '{"output":"PASS tests/sum.test.ts\\n     Tests  2 passed (2)","exitCode":0}', 2),
      dMsg("assistant", [dUse("f2", "Edit", { file_path: "src/sum.ts", old_str: "x", new_str: "y" })], 3),
      dRes("f2", "old_str not found in src/sum.ts", 4, true),
    ];
    fs.writeFileSync(path.join(dFolder, `${dFast}.jsonl`), dFastRecords.map((r) => JSON.stringify(r)).join("\n") + "\n");

    const dList = run("sessions", dRepo, "--agent", "droid");
    check("droid: sessions lists the folder's three Factory Droid CLI sessions (nested and flat) with their titles", dList.status === 0 && (dList.stdout.match(/Factory Droid CLI/g) ?? []).length >= 3 && dList.stdout.includes("Handle empty arguments") && dList.stdout.includes("Older Droid topic") && dList.stdout.includes("Inline launch result") && dList.stdout.includes("3, newest first"), dList.stdout || dList.stderr);
    const dJson = JSON.parse(run("recap", dRepo, "--agent", "droid", "--session", dSid.slice(0, 8), "--json").stdout || "{}");
    check(
      "droid: recap reads the transcript; tests fail then pass from Execute; edits, creates, an ApplyPatch and an outside edit count; a failed edit changed nothing; a background run is not a check",
      dJson.source === "droid" && dJson.session === dSid && dJson.checks?.map((c) => `${c.kind}:${c.outcome}`).join(",") === "test:fail,test:pass" && dJson.toolCalls === 15 && dJson.edited?.length === 3 && dJson.outside?.length === 1 && dJson.edited?.filter((f) => f.created === true).length === 2,
      { source: dJson.source, session: dJson.session, toolCalls: dJson.toolCalls, edited: dJson.edited?.length, outside: dJson.outside?.length, created: dJson.edited?.filter((f) => f.created === true).length, checks: dJson.checks?.map((c) => `${c.kind}:${c.outcome}`) },
    );
    const dFastJson = JSON.parse(run("recap", dRepo, "--agent", "droid", "--session", dFast.slice(0, 8), "--json").stdout || "{}");
    check(
      "droid: a fireAndForget run that finished during launch is a check (serialized exitCode 0); a failed Edit in a tool message changed nothing",
      dFastJson.source === "droid" && dFastJson.session === dFast && dFastJson.toolCalls === 2 && dFastJson.checks?.map((c) => `${c.kind}:${c.outcome}`).join(",") === "test:pass" && dFastJson.failedEdits === 1 && dFastJson.edited?.length === 0,
      { source: dFastJson.source, toolCalls: dFastJson.toolCalls, checks: dFastJson.checks?.map((c) => `${c.kind}:${c.outcome}`), failedEdits: dFastJson.failedEdits, edited: dFastJson.edited?.length },
    );
    const dText = run("recap", dRepo, "--agent", "droid", "--session", dSid.slice(0, 8));
    check(
      "droid: the text recap names the Factory Droid CLI session, flags the force push and the skipped test, and says the failed edit changed nothing",
      dText.status === 0 && dText.stdout.includes(`Factory Droid CLI session ${dSid.slice(0, 8)}`) && dText.stdout.includes("git push --force origin fix  (force push)") && dText.stdout.includes("1 edit failed and changed nothing.") && dText.stdout.includes("1 skip added"),
      dText.stdout.split("\n").slice(0, 12).join("\n") || dText.stderr,
    );
    const dOlderJson = JSON.parse(run("recap", dRepo, "--agent", "droid", "--session", dOlder.slice(0, 8), "--json").stdout || "{}");
    check("droid: the older (flat) session is read by id prefix", dOlderJson.source === "droid" && dOlderJson.session === dOlder && dOlderJson.toolCalls === 1 && dOlderJson.edited?.length === 0, { session: dOlderJson.session, toolCalls: dOlderJson.toolCalls });
    const dPath = JSON.parse(run("recap", dRepo, "--session", path.join(dFolder, `${dSid}.jsonl`), "--json").stdout || "{}");
    check("droid: --session <file.jsonl> is read as Factory Droid CLI's", dPath.source === "droid" && dPath.session === dSid && dPath.toolCalls === 15, { source: dPath.source, session: dPath.session, toolCalls: dPath.toolCalls });
    const dHtml = path.join(scratch, "droid-recap.html");
    const dExport = run("recap", dRepo, "--agent", "droid", "--export", dHtml);
    const dExported = fs.existsSync(dHtml) ? fs.readFileSync(dHtml, "utf8") : "";
    check("droid: --export labels the file as a Factory Droid CLI session and does not carry the folder's path", dExport.status === 0 && dExported.includes("Factory Droid CLI session") && !dExported.includes(dRepo), dExport.stderr || dExport.stdout.slice(0, 300));
  }

  // --- 51. Qoder CLI CN (2026-12-23) -----------------------------------------------------------------------
  {
    const qnRepo = newRepo(path.join("qodercn-work", "app"));
    const qnHome = path.join(scratch, "qodercn");
    const qnSlug = qnRepo.replace(/[^A-Za-z0-9]/g, "-");
    const qnFolder = path.join(qnHome, "projects", qnSlug);
    fs.mkdirSync(path.join(qnFolder, "8b1c2d3e-4f5a-4b6c-8d9e-0f1a2b3c4d5e", "subagents"), { recursive: true });
    const QNT = Date.UTC(2026, 11, 20, 10, 0, 0);
    const qnAt = (sec) => new Date(QNT + sec * 1000).toISOString();
    const qnSid = "8b1c2d3e-4f5a-4b6c-8d9e-0f1a2b3c4d5e";
    const qnUse = (id, name, input) => ({ type: "tool_use", id, name, input });
    let qnSeq = 0;
    const qnUser = (text, sec, extra = {}) => ({ type: "user", uuid: `u${++qnSeq}`, parentUuid: null, isSidechain: false, sessionId: qnSid, cwd: qnRepo, version: "1.2.3", userType: "external", timestamp: qnAt(sec), message: { role: "user", content: text }, ...extra });
    const qnCall = (sec, calls) => ({ type: "assistant", uuid: `a${++qnSeq}`, parentUuid: null, isSidechain: false, sessionId: qnSid, cwd: qnRepo, version: "1.2.3", userType: "external", timestamp: qnAt(sec), message: { id: `msg_${qnSeq}`, type: "message", role: "assistant", model: "qoder-pro", stop_reason: "tool_use", content: calls } });
    const qnResult = (sec, id, content, { isError, ...extra } = {}) => ({ type: "user", uuid: `r${++qnSeq}`, parentUuid: null, isSidechain: false, sessionId: qnSid, cwd: qnRepo, version: "1.2.3", userType: "external", timestamp: qnAt(sec), message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content, ...(isError ? { is_error: true } : {}) }] }, ...extra });
    const qnPatch = (file, oldS, newS, lines) => ({ type: "update", filePath: file, oldString: oldS, newString: newS, originalFile: oldS, structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines }] });
    const qnNewTest = 'import { test, expect } from "vitest";\nimport { sum } from "../src/sum";\n\ntest("adds", () => {\n  expect(sum(1, 2)).toBe(3);\n});\n';
    const qnCi = "name: CI\non: push\njobs:\n  test:\n    steps:\n      - run: npm test\n";
    const qnTestOld = "  expect(sum(1, 2)).toBe(3);";
    const qnTestNew = '  it.skip("rounds", () => {\n  expect(sum(1, 2)).toBe(3);\n  });';
    const qnRecords = [
      qnUser("Fix the rounding in sum() and run the tests", 0),
      qnCall(1, [qnUse("c1", "Edit", { file_path: "src/sum.ts", old_string: "  return a + b + 1;", new_string: "  return a + b;" })]),
      qnResult(2, "c1", "The file src/sum.ts has been updated.", { toolUseResult: qnPatch(path.join(qnRepo, "src/sum.ts"), "  return a + b + 1;", "  return a + b;", ["-  return a + b + 1;", "+  return a + b;"]) }),
      qnCall(3, [qnUse("c2", "Read", { file_path: "src/sum.ts" }), qnUse("c3", "Grep", { pattern: "sum", path: "src" })]),
      qnResult(4, "c2", "     1\tfunction sum(a, b) {"),
      qnResult(4.1, "c3", "src/sum.ts:1:function sum", { toolUseResult: { filenames: ["src/sum.ts"] } }),
      qnCall(5, [qnUse("c4", "Bash", { command: "npm test" })]),
      qnResult(6, "c4", "Exit code 1\nFAIL tests/sum.test.ts\nTests: 1 failed, 2 passed", { isError: true, toolUseResult: { stdout: "FAIL tests/sum.test.ts", stderr: "", exitCode: 1, interrupted: false } }),
      qnCall(7, [qnUse("c5", "Write", { file_path: "tests/sum.test.ts", content: qnNewTest })]),
      qnResult(8, "c5", "File created successfully at: tests/sum.test.ts", { toolUseResult: { type: "create", filePath: path.join(qnRepo, "tests/sum.test.ts"), content: qnNewTest, originalFile: null, structuredPatch: [] } }),
      qnCall(9, [qnUse("c6", "Edit", { file_path: "tests/sum.test.ts", old_string: qnTestOld, new_string: qnTestNew })]),
      qnResult(10, "c6", "The file tests/sum.test.ts has been updated.", { toolUseResult: qnPatch(path.join(qnRepo, "tests/sum.test.ts"), qnTestOld, qnTestNew, [`-${qnTestOld}`, '+  it.skip("rounds", () => {', "+  expect(sum(1, 2)).toBe(3);", "+  });"]) }),
      qnCall(11, [qnUse("c7", "Edit", { file_path: "src/missing.ts", old_string: "x", new_string: "y" })]),
      qnResult(12, "c7", "<tool_use_error>String to replace not found in file.</tool_use_error>", { isError: true }),
      qnCall(13, [qnUse("c8", "Bash", { command: "npm test" })]),
      qnResult(14, "c8", "PASS tests/sum.test.ts\nTest Files  1 passed (1)\n     Tests  2 passed (2)", { toolUseResult: { stdout: "PASS tests/sum.test.ts", stderr: "", exitCode: 0, interrupted: false } }),
      qnCall(15, [qnUse("c9", "Bash", { command: "git push --force origin fix" })]),
      qnResult(16, "c9", "", { toolUseResult: { stdout: "", stderr: "", exitCode: 0, interrupted: false } }),
      qnCall(17, [qnUse("c10", "PowerShell", { command: "npm test" })]),
      qnResult(18, "c10", "stdout:\nPASS tests/sum.test.ts\nTest Files  1 passed (1)\n     Tests  2 passed (2)\nstderr:\n(empty)", { toolUseResult: { stdout: "PASS tests/sum.test.ts", stderr: "", exitCode: 0, interrupted: false } }),
      qnCall(19, [qnUse("c11", "Edit", { file_path: path.join(scratch, "qodercn-elsewhere", "notes.txt"), old_string: "a", new_string: "b" })]),
      qnResult(20, "c11", "The file notes.txt has been updated.", { toolUseResult: qnPatch(path.join(scratch, "qodercn-elsewhere", "notes.txt"), "a", "b", ["-a", "+b"]) }),
      qnCall(21, [qnUse("c12", "Write", { file_path: ".github/workflows/ci.yml", content: qnCi })]),
      qnResult(22, "c12", "File created successfully at: .github/workflows/ci.yml", { toolUseResult: { type: "create", filePath: path.join(qnRepo, ".github/workflows/ci.yml"), content: qnCi, originalFile: null, structuredPatch: [] } }),
      { type: "summary", leafUuid: "a", summary: "Fixes the rounding in sum()" },
      { type: "ai-title", sessionId: qnSid, aiTitle: "Fix sum rounding" },
      { type: "custom-title", sessionId: qnSid, customTitle: "Handle empty arguments" },
    ];
    fs.writeFileSync(path.join(qnFolder, `${qnSid}.jsonl`), qnRecords.map((r) => JSON.stringify(r)).join("\n") + "\n");
    // The sub-agent's file (isSidechain, agentId): read with the session, counted as one sub-agent.
    fs.writeFileSync(
      path.join(qnFolder, qnSid, "subagents", "agent-sub1.jsonl"),
      [
        { type: "assistant", uuid: "s1", parentUuid: null, isSidechain: true, agentId: "sub1", sessionId: qnSid, cwd: qnRepo, timestamp: qnAt(23), message: { role: "assistant", content: [qnUse("sc1", "Read", { file_path: "README.md" })] } },
        { type: "user", uuid: "s2", parentUuid: "s1", isSidechain: true, agentId: "sub1", sessionId: qnSid, cwd: qnRepo, timestamp: qnAt(24), message: { role: "user", content: [{ type: "tool_result", tool_use_id: "sc1", content: "# app" }] } },
      ].map((r) => JSON.stringify(r)).join("\n") + "\n",
    );
    const qnOlder = "2e3f4a5b-6c7d-4e8f-9a0b-1c2d3e4f5a6b";
    const qnOlderRecords = [
      { type: "user", uuid: "o1", parentUuid: null, isSidechain: false, sessionId: qnOlder, cwd: qnRepo, timestamp: qnAt(-86400), message: { role: "user", content: "Add a test" } },
      { type: "assistant", uuid: "o2", parentUuid: "o1", isSidechain: false, sessionId: qnOlder, cwd: qnRepo, timestamp: qnAt(-86399), message: { role: "assistant", content: [qnUse("oc1", "Read", { file_path: "README.md" })] } },
      { type: "user", uuid: "o3", parentUuid: "o2", isSidechain: false, sessionId: qnOlder, cwd: qnRepo, timestamp: qnAt(-86398), message: { role: "user", content: [{ type: "tool_result", tool_use_id: "oc1", content: "# app" }] } },
      { type: "summary", leafUuid: "o3", summary: "Older Qoder CN topic" },
    ];
    const qnOlderFile = path.join(qnFolder, `${qnOlder}.jsonl`);
    fs.writeFileSync(qnOlderFile, qnOlderRecords.map((r) => JSON.stringify(r)).join("\n") + "\n");
    const qnOldTime = new Date(Date.now() - 2 * 86_400_000);
    fs.utimesSync(qnOlderFile, qnOldTime, qnOldTime);
    // A resumed/forked transcript opens with cached metadata records (no uuid): listed and read. Its PowerShell
    // failure's exit code sits at the END of a long output, and parallel results carry `toolUseResult` as an array.
    const qnMeta = "3f4a5b6c-7d8e-4f9a-8b1c-2d3e4f5a6b7c";
    const qnLong = Array.from({ length: 80 }, (_, i) => `compiling module ${i} ................ ok`).join("\n");
    const qnMetaRecords = [
      { type: "last-prompt", sessionId: qnMeta, lastPrompt: "Build the app" },
      { type: "custom-title", sessionId: qnMeta, customTitle: "Resumed after relocate" },
      { type: "relocated", sessionId: qnMeta, relocatedCwd: qnRepo },
      { type: "active-leaf", sessionId: qnMeta, leafUuid: "x", explicit: false, timestamp: qnAt(0) },
      { type: "user", uuid: "x1", parentUuid: null, isSidechain: false, sessionId: qnMeta, cwd: qnRepo, timestamp: qnAt(1), message: { role: "user", content: "Build the app" } },
      { type: "assistant", uuid: "x2", parentUuid: "x1", isSidechain: false, sessionId: qnMeta, cwd: qnRepo, timestamp: qnAt(2), message: { id: "mx2", type: "message", role: "assistant", model: "qoder-pro", stop_reason: "tool_use", content: [qnUse("pc1", "PowerShell", { command: "npm run build" }), qnUse("gc1", "Grep", { pattern: "sum", path: "src" })] } },
      {
        type: "user",
        uuid: "x3",
        parentUuid: "x2",
        isSidechain: false,
        sessionId: qnMeta,
        cwd: qnRepo,
        timestamp: qnAt(3),
        message: { role: "user", content: [{ type: "tool_result", tool_use_id: "pc1", is_error: true, content: `stdout:\n${qnLong}\nstderr:\n(empty)\nExit code 2` }, { type: "tool_result", tool_use_id: "gc1", content: "src/sum.ts:1:function sum" }] },
        toolUseResult: [{ stdout: qnLong, stderr: "", exitCode: 2, interrupted: false, isError: true }, { filenames: ["src/sum.ts"] }],
      },
    ];
    fs.writeFileSync(path.join(qnFolder, `${qnMeta}.jsonl`), qnMetaRecords.map((r) => JSON.stringify(r)).join("\n") + "\n");

    const qnList = run("sessions", qnRepo, "--agent", "qodercn");
    check("qodercn: sessions lists the folder's three Qoder CLI CN sessions, custom, metadata-first and summary titles", qnList.status === 0 && (qnList.stdout.match(/Qoder CLI CN/g) ?? []).length >= 3 && qnList.stdout.includes("Handle empty arguments") && qnList.stdout.includes("Older Qoder CN topic") && qnList.stdout.includes("Resumed after relocate") && qnList.stdout.includes("3, newest first"), qnList.stdout || qnList.stderr);
    const qnJson = JSON.parse(run("recap", qnRepo, "--agent", "qodercn", "--session", qnSid.slice(0, 8), "--json").stdout || "{}");
    check(
      "qodercn: recap reads the transcript and its sub-agent; tests fail then pass from Bash and PowerShell; edits, a new write and an outside edit count; a failed edit changed nothing",
      qnJson.source === "qodercn" && qnJson.session === qnSid && qnJson.checks?.slice(0, 3).map((c) => `${c.kind}:${c.outcome}`).join(",") === "test:fail,test:pass,test:pass" && qnJson.toolCalls === 13 && qnJson.subagents === 1 && qnJson.edited?.length === 3 && qnJson.outside?.length === 1 && qnJson.edited?.filter((f) => f.created === true).length === 2,
      { source: qnJson.source, session: qnJson.session, toolCalls: qnJson.toolCalls, subagents: qnJson.subagents, edited: qnJson.edited?.length, created: qnJson.edited?.filter((f) => f.created === true).length, checks: qnJson.checks?.map((c) => `${c.kind}:${c.outcome}`) },
    );
    const qnText = run("recap", qnRepo, "--agent", "qodercn", "--session", qnSid.slice(0, 8));
    check(
      "qodercn: the text recap names the Qoder CLI CN session, flags the force push and the skipped test, and says the failed edit changed nothing",
      qnText.status === 0 && qnText.stdout.includes(`Qoder CLI CN session ${qnSid.slice(0, 8)}`) && qnText.stdout.includes("git push --force origin fix  (force push)") && qnText.stdout.includes("1 edit failed and changed nothing.") && qnText.stdout.includes("1 skip added"),
      qnText.stdout.split("\n").slice(0, 12).join("\n") || qnText.stderr,
    );
    const qnOlderJson = JSON.parse(run("recap", qnRepo, "--agent", "qodercn", "--session", qnOlder.slice(0, 8), "--json").stdout || "{}");
    check("qodercn: the older session is read by id prefix", qnOlderJson.source === "qodercn" && qnOlderJson.session === qnOlder && qnOlderJson.toolCalls === 1 && qnOlderJson.edited?.length === 0, { session: qnOlderJson.session, toolCalls: qnOlderJson.toolCalls });
    const qnPath = JSON.parse(run("recap", qnRepo, "--session", path.join(qnFolder, `${qnSid}.jsonl`), "--json").stdout || "{}");
    check("qodercn: --session <file.jsonl> is read as Qoder CLI CN's, not Claude Code's or Qoder CLI's", qnPath.source === "qodercn" && qnPath.session === qnSid && qnPath.toolCalls === 13, { source: qnPath.source, session: qnPath.session, toolCalls: qnPath.toolCalls });
    const qnMetaJson = JSON.parse(run("recap", qnRepo, "--agent", "qodercn", "--session", qnMeta.slice(0, 8), "--json").stdout || "{}");
    check(
      "qodercn: a metadata-first transcript is a session; a PowerShell failure's exit code is read at the end of long output, and parallel results use the toolUseResult array",
      qnMetaJson.source === "qodercn" && qnMetaJson.session === qnMeta && qnMetaJson.checks?.map((c) => `${c.kind}:${c.outcome}:${c.why}`).join(",") === "build:fail:exit code 2" && qnMetaJson.reads?.files === 1 && qnMetaJson.edited?.length === 0,
      { source: qnMetaJson.source, session: qnMetaJson.session, checks: qnMetaJson.checks?.map((c) => `${c.kind}:${c.outcome}:${c.why}`), reads: qnMetaJson.reads?.files },
    );
    const qnHtml = path.join(scratch, "qodercn-recap.html");
    const qnExport = run("recap", qnRepo, "--agent", "qodercn", "--export", qnHtml);
    const qnExported = fs.existsSync(qnHtml) ? fs.readFileSync(qnHtml, "utf8") : "";
    check("qodercn: --export labels the file as a Qoder CLI CN session and does not carry the folder's path", qnExport.status === 0 && qnExported.includes("Qoder CLI CN session") && !qnExported.includes(qnRepo), qnExport.stderr || qnExport.stdout.slice(0, 300));
  }

  // --- 52. Devin CLI (2026-12-23) -------------------------------------------------------------------------
  {
    const vRepo = newRepo(path.join("devin-work", "app"));
    const vData = path.join(scratch, "devin");
    const vMainDir = writeDevinFileStore(vData, devinStory(vRepo), { torn: true });
    writeDevinFileStore(vData, devinOldStory(vRepo));
    const vOldLog = path.join(vData, "cli", "sessions", DEVIN_OLDER, "log.jsonl");
    const vOldTime = new Date(Date.now() - 2 * 86_400_000);
    fs.utimesSync(vOldLog, vOldTime, vOldTime);
    const vRun = (data, ...args) => spawnSync(process.execPath, [entry, ...args], { encoding: "utf8", env: { ...env, VIBE_ATLAS_DEVIN_DIR: data } });

    const vList = vRun(vData, "sessions", vRepo, "--agent", "devin");
    check(
      "devin: sessions lists the folder's two Devin CLI sessions from the file store, titles and count",
      vList.status === 0 && (vList.stdout.match(/Devin CLI/g) ?? []).length >= 2 && vList.stdout.includes("Handle empty arguments") && vList.stdout.includes("Older Devin topic") && vList.stdout.includes("2, newest first"),
      vList.stdout || vList.stderr,
    );
    const vJson = JSON.parse(vRun(vData, "recap", vRepo, "--agent", "devin", "--session", DEVIN_MAIN.slice(0, 8), "--json").stdout || "{}");
    check(
      "devin: recap reads the file store's log and meta; tests fail then pass, a build fails, a lint run with no result is unknown; edits, creates, apply_patch and notebook_edit count; a failed edit changed nothing",
      vJson.source === "devin" && vJson.session === DEVIN_MAIN && vJson.checks?.map((c) => `${c.kind}:${c.outcome}`).join(",") === "test:fail,test:pass,build:fail,lint:unknown" && vJson.toolCalls === 19 && vJson.edited?.length === 4 && vJson.outside?.length === 1 && vJson.edited?.filter((f) => f.created === true).length === 2,
      { source: vJson.source, session: vJson.session, toolCalls: vJson.toolCalls, edited: vJson.edited?.length, outside: vJson.outside?.length, created: vJson.edited?.filter((f) => f.created === true).length, checks: vJson.checks?.map((c) => `${c.kind}:${c.outcome}`) },
    );
    const vText = vRun(vData, "recap", vRepo, "--agent", "devin", "--session", DEVIN_MAIN.slice(0, 8));
    check(
      "devin: the text recap names the Devin CLI session, flags the force push and the skipped test, and says the failed edit changed nothing",
      vText.status === 0 && vText.stdout.includes(`Devin CLI session ${DEVIN_MAIN.slice(0, 8)}`) && vText.stdout.includes("git push --force origin fix  (force push)") && vText.stdout.includes("1 edit failed and changed nothing.") && vText.stdout.includes("1 skip added") && vText.stdout.includes("Edited 4 files in 4 areas"),
      vText.stdout.split("\n").slice(0, 12).join("\n") || vText.stderr,
    );
    const vOlderJson = JSON.parse(vRun(vData, "recap", vRepo, "--agent", "devin", "--session", DEVIN_OLDER.slice(0, 8), "--json").stdout || "{}");
    check("devin: the older session is read by id prefix", vOlderJson.source === "devin" && vOlderJson.session === DEVIN_OLDER && vOlderJson.toolCalls === 1 && vOlderJson.edited?.length === 0, { session: vOlderJson.session, toolCalls: vOlderJson.toolCalls });
    const vPath = JSON.parse(vRun(vData, "recap", vRepo, "--session", path.join(vMainDir, "log.jsonl"), "--json").stdout || "{}");
    check("devin: --session <log.jsonl> is read as Devin CLI's", vPath.source === "devin" && vPath.session === DEVIN_MAIN && vPath.toolCalls === 19, { source: vPath.source, session: vPath.session, toolCalls: vPath.toolCalls });

    // The default store: sessions.db with message_nodes, subagent_heads and a hidden summarizer session.
    const vDbData = path.join(scratch, "devin-db");
    const vDb = await writeDevinDb(vDbData, [devinStory(vRepo), devinOldStory(vRepo)], [devinHiddenStory(vRepo)]);
    const vDbList = vRun(vDbData, "sessions", vRepo, "--agent", "devin");
    check(
      "devin: sessions reads the SQLite store (sessions.db), skips the hidden session",
      vDbList.status === 0 && (vDbList.stdout.match(/Devin CLI/g) ?? []).length >= 2 && vDbList.stdout.includes("Handle empty arguments") && vDbList.stdout.includes("Older Devin topic") && vDbList.stdout.includes("2, newest first") && !vDbList.stdout.includes(DEVIN_HIDDEN),
      vDbList.stdout || vDbList.stderr,
    );
    const vDbJson = JSON.parse(vRun(vDbData, "recap", vRepo, "--agent", "devin", "--session", DEVIN_MAIN.slice(0, 8), "--json").stdout || "{}");
    check(
      "devin: recap reads message_nodes; the subagent's chain is excluded; checks and edits match the file store",
      vDbJson.source === "devin" && vDbJson.session === DEVIN_MAIN && vDbJson.toolCalls === 19 && vDbJson.edited?.length === 4 && vDbJson.outside?.length === 1 && vDbJson.checks?.map((c) => `${c.kind}:${c.outcome}`).join(",") === "test:fail,test:pass,build:fail,lint:unknown",
      { source: vDbJson.source, session: vDbJson.session, toolCalls: vDbJson.toolCalls, edited: vDbJson.edited?.length, checks: vDbJson.checks?.map((c) => `${c.kind}:${c.outcome}`) },
    );
    const vDbPath = JSON.parse(vRun(vDbData, "recap", vRepo, "--session", vDb, "--json").stdout || "{}");
    check("devin: --session <sessions.db> is read as Devin CLI's, the newest session", vDbPath.source === "devin" && vDbPath.session === DEVIN_MAIN && vDbPath.toolCalls === 19, { source: vDbPath.source, session: vDbPath.session, toolCalls: vDbPath.toolCalls });
    const vHtml = path.join(scratch, "devin-recap.html");
    const vExport = vRun(vData, "recap", vRepo, "--agent", "devin", "--export", vHtml);
    const vExported = fs.existsSync(vHtml) ? fs.readFileSync(vHtml, "utf8") : "";
    check("devin: --export labels the file as a Devin CLI session and does not carry the folder's path", vExport.status === 0 && vExported.includes("Devin CLI session") && !vExported.includes(vRepo), vExport.stderr || vExport.stdout.slice(0, 300));
  }

} catch (error) {
  check("no exception in the check itself", false, String(error?.stack ?? error));
} finally {
  cleanup();
}
console.log(`\n${checks - failures}/${checks} checks passed`);
process.exit(failures === 0 ? 0 : 1);
