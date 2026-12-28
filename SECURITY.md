# Security

Vibe Atlas reads source code, so its boundaries matter.

## What the server can access

- It maps exactly one directory, the **workspace root** (`--root`, default: the working directory).
- Every caller-supplied path is resolved, symlinks are followed, and the real path must stay inside
  that root. Escapes (`..`, absolute paths, symlinks pointing out) are refused with an error.
  `--allow-any-path` disables this; it is off by default.
- File previews read at most 64 KB and truncate lines at 400 characters.
- The scan honors `.gitignore` and skips `.git`, `node_modules`, and build output. Files over 512 KB
  are not read in full.

## The browser view

- Binds to `127.0.0.1` only.
- Every request needs the per-process random token from the printed link, compared in constant time.
- Requests with a non-loopback `Host` header are refused, which blocks DNS rebinding.
- `GET`, plus one `POST /api/tool` that the optional Claude Code hook uses to name the tool behind a
  change; it is checked for the same token and `Host` header as every `GET`. Strict
  `Content-Security-Policy`, `X-Content-Type-Options: nosniff`.
- The page is served from the server itself, so no third-party script or style ever loads.

## MCP transport

- stdio by default: no network listener for MCP.
- `--http` binds to `127.0.0.1` only (there is no option to bind elsewhere) and keeps the MCP SDK's
  `Host` header check, which blocks DNS rebinding.
- **No browser origin may call it by default.** A request that carries an `Origin` header (only
  browsers send one) is refused with 403 unless that exact origin (scheme, host and port) was given
  with `--allow-origin` (repeatable, or `VIBE_ATLAS_ALLOW_ORIGIN`, comma-separated). This stops a web
  page you happen to have open, including one served from another port on localhost, from calling
  the server and reading file previews. CORS headers are sent only to allowed origins, never `*`.
  `*`, `null` and origins with a path are refused at start-up.
- **Token.** `--token` (or `VIBE_ATLAS_TOKEN`, at least 16 characters) makes every request to
  `/mcp` need `Authorization: Bearer <token>`, compared in constant time; a missing or wrong token
  gets 401. As soon as any origin is allowed, a token is required: if none was given, a random one
  is generated and printed on the `token:` line at start-up. A token you chose is not printed.
- MCP clients that are not browsers (they send no `Origin`) connect as before when no token is set.
- **Errors from `/mcp` are JSON-RPC errors in JSON**, never an HTML error page or a stack trace: a
  malformed or oversized body (over 4 MB) gets `-32700` / `-32600`, an unknown path 404, and `GET
  /mcp` 405 (the stateless server opens no SSE stream and keeps no server-initiated messages).

## Documents and transcript parsers

- Every HTML document (`export`, `digest`, `report`, `search`, `timeline`, `weekly`,
  `compare-sessions`, `import`, `recap --export`) is one self-contained page: CSS (and, for
  `recap --export`, its replay script) allowed by SHA-256 hash in a `Content-Security-Policy`
  that blocks everything else, no external URL, link or image, and every value from a transcript
  escaped. Markdown documents escape table cells and headings and fence code spans with a longer
  backtick run than the text holds. `sessions --csv` prefixes formula-like text (`=`, `+`, `-`,
  `@`, tab, CR) with `'`.
- Printed documents mask secrets: secret-named variables, flags and hyphenated headers, URL
  passwords, `curl -u user:pass`, PEM private-key blocks, well-known key shapes (OpenAI/Anthropic
  `sk-…`, Stripe `sk_live_`/`rk_live_`/`whsec_`, GitHub `gh?_`/`github_pat_`, Slack `xox?_`/`xapp-`,
  AWS key ids, npm, GitLab, Google `AIza…`, Hugging Face `hf_`, Shopify `shp*`, Square `sq0*`,
  JWTs) and long opaque strings. The home folder is written `~`.
- Transcripts and config files are read as data: paths come from JSON keys as own properties only
  (a `__proto__`/`constructor`/`prototype` key cannot reach `Object.prototype`), and the regexes
  over transcript text and file names are linear (no backtracking that a long input can turn
  quadratic).
- `vibe-atlas import` reads at most 25 MB per file and at most 100,000 items per array; a larger
  file or array is refused with one plain sentence.

## Reporting

Open a private security advisory on the repository (Security → Report a vulnerability) rather than
a public issue. Include the version, the command, and a reproduction. Please do not include real
source code from private repositories in reports.
