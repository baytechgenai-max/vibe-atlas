# Owner-only actions for the launch

Only the owner can do these: they need the owner's accounts, apps, machine or public voice. In
order. Everything else in [checklist.md](checklist.md) the lead or an agent can do.

1. **Review the repositioning** (D2): `key_decisions/2026-12-15-any-agent-repositioning.md`. Approve
   or change the hook "Watch your AI agent work on a live map of your codebase."
2. ~~**Name the GitHub organization**~~ Done 2026-12-20: the repository is public at
   `baytechgenai-max/vibe-atlas`, and `backend/package.json`, `code/dsh-plugin/package.json` and
   `infra/registry/server.json` point there. Still open: whether the npm packages go under a scope.
3. **npm account:** reserve `vibe-atlas` and `dsh-vibe-atlas` (or one scope) soon: the repository is public
   since 2026-12-20 and the README names them (both were still unregistered on 2026-12-20), turn on 2FA, add the
   repository's release workflow as a trusted publisher for both packages (steps in the header of
   `infra/github/workflows/release.yml`). Agents are not logged in to npm and must not be.
4. **D4 real-host run** (about 15 minutes per host): Claude Desktop, ChatGPT and VS Code for the
   inline view; Claude Code, Cursor and Codex with the README's quick start and MCP config. Write
   down what rendered and what broke (checklist A1).
5. **Check the ≤15 s clip.** An agent recorded one from its own session on a clone of
   facebook/react (`docs/assets/demo-real.mp4`, the README hero; whole map, 2×). Its end card
   shows `github.com/…/vibe-atlas`; after publishing, re-cut with `PUBLISHED=1` (demo-clip.md). Watch it once; if you want the
   split-screen version with the terminal visible, record it yourself: [demo-clip.md](demo-clip.md).
6. **Approve the release:** tag `v0.1.0` (or approve the workflow run) so CI publishes with
   provenance.
7. **Make the repository public**, set its description, website (https://vibe-atlas.pages.dev/)
   and topics, upload `docs/assets/social-preview.png` as the social preview (re-made from the
   current demo on 2026-12-15), enable Discussions.
   Agents must not change repository visibility or settings.
8. **Optional: a custom domain** for the demo (e.g. `atlas.<your domain>` → the `vibe-atlas` Pages
   project) in the Cloudflare dashboard.
9. **Post**, in the order in checklist section C, editing each draft into your own voice:
   [show-hn.md](show-hn.md), [x-thread.md](x-thread.md), [reddit.md](reddit.md). Fill in the
   `<org>` links and the D4 result placeholder in the Show HN comment first.
10. **Submit to the registries and lists** in checklist section D that need your GitHub or site
    logins: the MCP Registry (`mcp-publisher login github` as an org admin), Glama (`glama.json`
    with your GitHub user as maintainer), mcpservers.org, PulseMCP, mcp.so, cursor.directory; the
    awesome-claude-code issue form after 14 days or 100 stars.
11. **Still open from earlier:** post the `dsh-mcp-apps` issue
    (`reviews/2026-12-11-dsh-mcp-apps-issue-draft.md`) if you still want to, and review the
    2026-12-12 optimize calls (`key_decisions/2026-12-12-optimize-calls.md`).
12. **V3 user test** (2026-12-13 decision log): show it to 3–5 people who let agents run for 30+
    minutes and ask "would you keep this open while the agent works?" Can run before or right
    after launch.
