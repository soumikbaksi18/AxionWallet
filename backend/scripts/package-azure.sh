#!/usr/bin/env bash
set -euo pipefail

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
output="${1:?Usage: bash backend/scripts/package-azure.sh OUTPUT_DIRECTORY [COMMIT_SHA]}"
release="${2:-$(git -C "$repo" rev-parse HEAD)}"
[[ "$release" =~ ^[a-f0-9]{40}$ ]] || { echo 'Expected a full commit SHA' >&2; exit 1; }
mkdir -p "$output"
output="$(cd "$output" && pwd)"
stage="$(mktemp -d)"
trap 'rm -rf -- "$stage"' EXIT

mkdir -p "$stage"/{backend,shared,contracts/deployments}
cp -R "$repo"/backend/{dist,drizzle,package.json,package-lock.json} "$stage/backend/"
cp -R "$repo"/shared/{dist,package.json,package-lock.json} "$stage/shared/"
cp "$repo/contracts/deployments/sepolia.json" "$stage/contracts/deployments/"
printf '%s\n' "$release" > "$stage/backend/release-sha"

# App Service runs Linux x64. npm consumes only dependencies recorded in the lockfiles.
for package in shared backend; do
  npm --prefix "$stage/$package" ci --omit=dev --ignore-scripts \
    --os=linux --cpu=x64 --libc=glibc --no-audit --no-fund
done
test -f "$stage/backend/node_modules/@libsql/linux-x64-gnu/index.node"
test -L "$stage/backend/node_modules/@axion/shared"

# Use a fresh archive and preserve the relative npm workspace link.
(
  cd "$stage"
  zip -qry "$stage/axion-backend.zip" backend shared contracts
)
mv "$stage/axion-backend.zip" "$output/"
(
  cd "$output"
  shasum -a 256 axion-backend.zip > axion-backend.zip.sha256
)
