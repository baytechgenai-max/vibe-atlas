#!/usr/bin/env bash
# Build, verify and pack both npm packages. Publishing is done by CI (infra/github/workflows/release.yml).
set -euo pipefail
cd "$(dirname "$0")/../.."

echo "== install =="
bun install --frozen-lockfile

echo "== typecheck =="
bun run typecheck

echo "== build =="
bun run build

echo "== tests =="
bun run test

echo "== release rehearsal: pack, offline install, MCP over stdio, dsh plugin =="
node infra/scripts/pack-check.mjs

echo "== pack: vibe-atlas =="
(cd backend && npm pack)

echo "== pack: dsh-vibe-atlas =="
(cd code/dsh-plugin && npm pack)

cat <<'EOF'

Packed tarballs:
  backend/vibe-atlas-<version>.tgz
  code/dsh-plugin/dsh-vibe-atlas-<version>.tgz

The dsh-vibe-atlas tarball here has vibeAtlas.serverOnNpm false, so its default npx command
refuses to run. The release workflow sets it to true after it publishes the server.
EOF

# The packages name a placeholder GitHub organization until the owner names the real one. npm
# provenance checks `repository.url` against the repository that built the package, so a release
# with the placeholder must not go out.
if grep -q 'GITHUB-ORG-TBD' backend/package.json code/dsh-plugin/package.json infra/registry/server.json; then
  echo "" >&2
  echo "Not ready to publish: repository/homepage/bugs still name the placeholder org GITHUB-ORG-TBD." >&2
  echo "Replace it in backend/package.json, code/dsh-plugin/package.json and infra/registry/server.json once the org is named." >&2
  exit 1
fi

cat <<'EOF'

Publishing happens in CI, not here: push a v<version> tag and the release workflow
(infra/github/workflows/release.yml) publishes both packages with --provenance. The npm
account that owns them must have 2FA on.
EOF
