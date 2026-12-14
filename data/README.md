# data

- `samples/`: one real snapshot and its text summary, taken from the public
  [`modelcontextprotocol/ext-apps`](https://github.com/modelcontextprotocol/ext-apps) repository.
  Useful for loading the map without scanning anything: `vibe-atlas scan --json` produces the same
  format.
- `fixtures/mini-repo/`: a six-file toy project committed as-is, for documentation screenshots and
  quick manual checks. Regenerate it with `node infra/scripts/make-fixture.mjs`.

Nothing here is read at runtime by the server; the server always scans the directory it is given.
