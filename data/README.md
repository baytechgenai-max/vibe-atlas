# data

- `samples/`: one real snapshot and its text summary, taken from the public
  [`modelcontextprotocol/ext-apps`](https://github.com/modelcontextprotocol/ext-apps) repository.
  Useful for loading the map without scanning anything: `vibe-atlas scan --json` produces the same
  format.
- `samples/opencode.snapshot.json` and `samples/opencode.demo.json`: the web demo's data, from the
  public [`anomalyco/opencode`](https://github.com/anomalyco/opencode) repository (formerly `sst/opencode`) at a pushed commit (the commit
  and date are in `opencode.demo.json`). The snapshot is the map only (paths, sizes, churn, dates).
  `opencode.demo.json` also holds the first 40 lines of the five files the demo's scripted session
  touches, for the details panel. Those lines are from opencode, MIT License, Copyright (c) 2025
  opencode. Regenerate both with `infra/scripts/make-demo-snapshot.mjs`.
- `fixtures/mini-repo/`: a six-file toy project committed as-is, for documentation screenshots and
  quick manual checks. Regenerate it with `node infra/scripts/make-fixture.mjs`.

Nothing here is read at runtime by the server; the server always scans the directory it is given.
