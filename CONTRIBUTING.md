# Contributing

Thanks for helping. This project is small enough to keep the rules short.

## Set up

```sh
bun install
bun run build
bun run typecheck
bun run test
```

Node 20+ and `git` are needed at runtime; Bun builds and tests.

## Before opening a pull request

- `bun run build && bun run typecheck && bun run test` all pass. End-to-end tests run the built
  server, so build first.
- A behavior change comes with a test that fails without it. Scanner, ranking, store, treemap and
  UI logic tests live in `backend/tests/`; the end-to-end suite drives a real MCP client.
- Keep the module boundaries `backend/tests/boundaries.test.ts` enforces: views and components never
  import the source, settings runtime or app layer; only `frontend/src/source/mcp.ts` imports the
  MCP SDK; each source module stays under 250 lines.
- Changed a dependency? `bun.lock` is what the suite installs and `package-lock.json` is what the
  README's quick start installs (`npm ci`, no bun): run `node infra/scripts/npm-lock.mjs` so they
  agree (`backend/tests/lockfiles.test.ts` checks).
- Run the browser checks when you touch the UI. Start `node backend/dist/index.js open <dir>
  --companion-port <port>` and headless Chrome with `--remote-debugging-port=<cdp>`, then run
  `infra/scripts/ui-check.mjs`, `ui-check-views.mjs` and `ui-check-interaction.mjs` (the last needs
  the fixture from `ui-check-fixture.mjs`) with the printed link, and `ui-check-states.mjs <cdp>`,
  which starts its own server. Each fails on any console error. The exact commands are in
  [STATUS.md](STATUS.md#commands).
- Changes to polling, `_meta` or the App Bridge path also run `infra/scripts/host-check.mjs` in its
  plain, `strip_meta`, parallel and cadence modes (see `infra/host-check/README.md`).
- Changes to either `package.json`, the build or the plugin bundle run
  `node infra/scripts/pack-check.mjs`: it packs both packages, installs the server offline and talks
  MCP to the installed bin. A real `dsh` 0.2.x check is `dsh plugin --profile test add
  ./code/dsh-plugin` in a throwaway `DSH_HOME`.
- Keep one revision per reply: a reply's `rev` (or `ETag`) must describe exactly the data it
  carries, or a client will skip a change. `backend/tests/change-detection.test.ts` and
  `source-revisions.test.ts` cover it.

## Style

- TypeScript strict; no `any` without a comment saying why narrowing is impossible.
- Comments explain why, not what. Keep them local to the code they describe.
- UI text is sentence case. Colors come from the CSS variables at the top of `frontend/src/style.css`
  so light and dark stay coherent.
- A message the user sees says what happened and what to do next ("Permission denied: cannot read
  … Check the folder's permissions"), not only what failed. Scan notes live in
  `backend/src/scan-notes.ts`, shared by the model's summary and the view.
- Security rules are not negotiable: every path from a caller is resolved and confined to the
  workspace root; the browser view stays on loopback with its token and Host checks.

## Good first issues

- A language in `backend/src/languages.ts` with the wrong color.
- Treemap labels that clip on narrow tiles.
- A host that renders the view differently than `infra/host-check` does — tell us which.

## License

Contributions are MIT, same as the project.
