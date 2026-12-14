# 2026-12-11 — Release readiness (local rehearsal)

Scope: the two npm packages, `vibe-atlas` (the MCP server, `backend/`) and `dsh-vibe-atlas` (the
DeepSeek Harness plugin, `code/dsh-plugin/`), at 0.1.0. Everything here was run locally and
offline. Nothing was published, and nothing needed the network. The owner asked to skip
verification that needs the web, a Windows runner or a live commercial host, so those items are
listed as blocked, not failed.

Reproduce with `bun run build && node infra/scripts/pack-check.mjs` (20 checks). `release.sh` and
the CI workflow now run it too.

## Packaging bugs found and fixed

| # | Bug | Effect | Fix |
|---|---|---|---|
| 1 | `backend/package.json` had `"main": "dist/server.js"`, a file the build never makes | `import("vibe-atlas")` or a tool that reads `main` hits a missing file | `main` removed. The package is a CLI (`bin`) only |
| 2 | The eight bundled runtime libraries (`@modelcontextprotocol/*`, `express`, `cors`, `zod`) were listed as `dependencies`, though `bun build` inlines them into `dist/index.js` | `npx vibe-atlas` (the dsh plugin's default command) downloaded and installed them for nothing on first run. `npm install --offline` of the tarball failed: `ENOTCACHED … @modelcontextprotocol/express` | Moved to `devDependencies` and `bun.lock` updated (`--frozen-lockfile` passes). The offline install now adds exactly one package |
| 3 | The server package carried the `dsh-plugin` keyword | A keyword-based plugin search would list a package with no dsh manifest next to the real plugin. Whether the dsh marketplace searches by this keyword was not checked | Keyword removed from the server and kept on `dsh-vibe-atlas`; a test pins both |
| 4 | The npm README sent "full documentation" to the DeepSeek Harness repository | Wrong link on the npm page | Line replaced with a note on the self-contained bundle. The real repository link needs the owner (below) |
| 5 | `release.sh` packed the tarballs but never installed or ran them | A broken tarball would only show up after publishing | Added `pack-check.mjs` to `release.sh` and CI. `*.tgz` is in `.gitignore` |

`backend/tests/packaging.test.ts` (10 tests; 8 in loop 4) pins the static side of these:
- no runtime dependencies;
- a bin in `dist`, and no `main`;
- the version matches what the server reports;
- the keyword split;
- the UI copied next to the bin;
- every file the plugin names exists;
- the profile row matches the plugin name;
- the plugin's default `vibe-atlas@^0.1.0` range accepts the server version;
- both packages point at one repository, each with its own `directory` (added 2026-12-11);
- all three license copies are identical and held by "Vibe Atlas contributors" (added 2026-12-11).

The plugin consistency test moved there from `treemap.test.ts`.

## Checklist

### Ready

- [x] **Tarball contents.**
  - `vibe-atlas`: 5 files, 609 KB packed:
    - `LICENSE`, `README.md`, `package.json`;
    - `dist/index.js`, the bin, with a shebang;
    - `dist/ui/atlas.html`, the `ui://` resource.
  - `dsh-vibe-atlas`: 7 files, 4.1 KB: `LICENSE`, `README.md`, `package.json`, `index.js`,
    `cordis.patch.yml`, `icon.svg`, `locale/en.json`.
  - Neither holds sources, tests, fixtures or scripts.
- [x] **Licenses.** MIT in both packages, identical to the root `LICENSE`.
- [x] **Offline install.** `npm install --offline <tarball>` into an empty project succeeds and adds
  only `vibe-atlas`. `node_modules/.bin/vibe-atlas --version` prints `0.1.0`.
- [x] **MCP over stdio from the installed bin**, on the mini-repo fixture:
  - `initialize` (vibe-atlas 0.1.0);
  - `tools/list`: 5 tools, and `atlas_data`/`file_preview` are app-only;
  - `resources/read ui://vibe-atlas/atlas.html`: `text/html;profile=mcp-app`, 303 KB, no external
    scripts;
  - `show_atlas`: a summary, `_meta.atlas` and `_meta.atlasRev`;
  - `highlight_files`, then a `since` poll answered `notModified`;
  - `vibe-atlas scan` prints a summary.
- [x] **Node versions.** The built bin runs and lists its tools on Node 20.19.4, 22.23.2 and
  24.22.0 (local nvm installs).
- [x] **dsh plugin, packed.**
  - `main`, `icon`, every `exports` target and the bundle patch exist in the tarball.
  - The patch row `id: vibe-atlas` loads `name: dsh-vibe-atlas`.
  - The module exports `name = 'vibe-atlas'` and `inject = ['mcpManager']`.
  - `apply` registers one stdio server with the configured `--root`.
  - The exact registered command, `npx -y vibe-atlas@^0.1.0 --stdio --root <dir>`, run offline from
    the scratch project, starts the packed server and lists 5 tools.
  - All of this ran against a stand-in MCP manager and a minimal stand-in for the
    `@deepseek-ai/schemastery` peer. See Blocked.
- [x] **Gates.** Typecheck clean; `bun test` 396/0 (2026-12-11, after the owner decisions;
  390/0 in loop 4); build; `pack-check.mjs` 20/20; browser suites and host checks green in loop 4
  (see `logs/2026-12-11-loop4.md`, not rerun after the one-line view change).

### Blocked (needs the web, a runner or software not on this machine)

- [ ] **npm name availability** for `vibe-atlas` and `dsh-vibe-atlas`. Needs a registry lookup.
- [ ] **A real `dsh plugin add` of the packed tarball.**
  - `dsh` is not installed here, and the earlier `0.2.2-rc.5`/`0.2.3-alpha.3` checks used a
    checkout, not the tarball.
  - The Schemastery stand-in proves the `Config` shape, but not the real library's validation.
- [ ] **Windows.** The non-blocking `windows-latest` job has never run.
- [ ] **Docker image rebuild.** No docker this loop: the Colima disk is full. The image only copies
  `dist`, so the dependency move cannot change it, but it was not rebuilt.
- [ ] **A real commercial MCP Apps host** (Claude, ChatGPT, VS Code) rendering the packed `ui://`
  resource.

### Owner decisions (2026-12-11)

- [x] **Version.** 0.1.0 for both packages.
- [x] **Publish rights and provenance.** Publish from CI with `--provenance`, with 2FA on the npm
  account. `infra/github/workflows/release.yml` (new, not run) publishes both packages on a
  `v<version>` tag after every gate and `pack-check.mjs`, with OIDC (`id-token: write`). Its header
  lists the npm-side setup: a trusted publisher per package, 2FA, and possibly a one-off token for
  the very first publish. `release.sh` still never publishes; it now points at the workflow.
- [x] **Version coupling.** Keep the plugin's `vibe-atlas@^0.1.0`: a 0.2.0 server needs a plugin
  release with a new range. Pinned by `packaging.test.ts`.
- [x] **Copyright holder.** "Vibe Atlas contributors". Confirmed: the root `LICENSE`,
  `backend/LICENSE` and `code/dsh-plugin/LICENSE` are identical and name it. A new packaging test
  pins it.
- [x] **Open product decisions.** All decided (see `STATUS.md`, "Owner decisions (2026-12-11)"). For
  the release notes: Enter/Space opens details and the canvas role stay as shipped; 44 px header
  targets are deferred; option C (no `dsh` renderer); the opt-in `--snapshot-in-result` flag shipped,
  off by default; submodules are not drawn in 0.1 (the README says how to map one on its own).

### Still needs owner

- [ ] **GitHub organization name.** The repository goes under an organization that is not named
  yet. Both `package.json` files now carry `repository` (with `directory`), `homepage` and `bugs`
  pointing at `https://github.com/GITHUB-ORG-TBD/vibe-atlas`. Both the org and the repository name
  `vibe-atlas` are placeholders. `release.sh` exits non-zero and the release workflow stops while
  `GITHUB-ORG-TBD` is present, because npm provenance checks `repository.url` against the
  repository that builds the package. When the org is named, also add a documentation link to
  `backend/README.md`.

## Verdict

The tarballs are correct and self-contained, and they work offline on Node 20, 22 and 24. Nothing
local blocks a 0.1.0 publish. The owner settled every release decision on 2026-12-11 except the
GitHub organization name. Once it is named: replace `GITHUB-ORG-TBD`, set up trusted publishing
and 2FA on npm, copy the workflows into `.github/`, and tag `v0.1.0`. The verification steps that
were deliberately skipped (Blocked, above) remain.
