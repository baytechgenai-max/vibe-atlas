# 2026-12-15 — Who may call `--http`

**Context.** The claims audit flagged `--http`: `cors()` allowed every origin and `/mcp` had no
credentials. The MCP SDK's Express app already refused non-localhost origins and foreign `Host`
headers, but any page on any localhost port could read file previews through it.

**Decision** (made by the agent for the owner; review welcome):

1. **No browser origin by default.** A request with an `Origin` header must match an exact origin
   given with `--allow-origin` (or `VIBE_ATLAS_ALLOW_ORIGIN`). `*` and `null` are refused at
   start-up. Rejected: keeping the SDK's hostname-only check (allows every localhost port) and
   wildcard ports.
2. **Token tied to origins.** `--token` / `VIBE_ATLAS_TOKEN` is optional, but allowing any origin
   turns one on; if none was given, one is generated and printed. Rejected: refusing to start
   without `--token` (one more step for the only browser user, the test harness) and a mandatory
   token for every `--http` use (breaks non-browser clients such as `poll-bytes.mjs` and
   `record-demo.mjs`, which cannot be reached by a web page anyway once origins are closed).
3. **A token the user chose is not printed**, only a generated one: hosts often keep a server's
   stderr in their logs.
4. **No option to bind beyond 127.0.0.1.** The brief allowed "token required when not loopback";
   not adding a bind option keeps that case impossible instead of guarded.
5. **The flags are usage errors with stdio** (and the env vars are ignored there): stdio has no
   origins or headers, so a flag there is a mistake, not a setting.

Evidence and tests: `logs/2026-12-15-claims-fix.md`.
