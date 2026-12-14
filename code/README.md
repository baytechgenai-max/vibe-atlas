# code

The DeepSeek Harness plugin bundle, to be published as `dsh-vibe-atlas` with 0.1.0 (not on npm yet).

- `dsh-plugin/package.json` declares `dsh.bundle.patch`; `dsh plugin add` reads that key to decide
  the package is a bundle and appends it to the profile's bundle list.
- `dsh-plugin/cordis.patch.yml` is the layer the profile applies: it inserts one row, `vibe-atlas`,
  that loads `dsh-vibe-atlas`.
- `dsh-plugin/index.js` is the plugin. It waits for `ctx.mcpManager` (`inject`) and registers the
  Vibe Atlas MCP server for the plugin's lifetime with `ctx.mcpManager.register`. Options are
  validated by a Schemastery `Config` exported alongside `apply`.
- `dsh-plugin/locale/en.json` supplies the Discover-page title and description; `icon.svg` is the
  marketplace icon.

Install from a checkout while developing:

```sh
DSH_HOME=$(mktemp -d) dsh plugin --profile test add ./code/dsh-plugin
DSH_HOME=$DSH_HOME dsh --profile test --dump-config | grep -A6 'dsh-vibe-atlas'
```

`dsh` requires Node 24.9+; the MCP server itself runs on Node 20+.
