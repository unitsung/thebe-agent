#!/usr/bin/env bash
set -euo pipefail

image=${1:?expected local image}
platform=${2:?expected linux/amd64 or linux/arm64}
revision=${3:?expected full commit SHA}
version=${4:?expected package version}

[[ "$revision" =~ ^[0-9a-f]{40}$ ]] || { echo "Expected a full commit SHA" >&2; exit 1; }
metadata=$(docker image inspect "$image" --format '{{.Os}}/{{.Architecture}} {{index .Config.Labels "org.opencontainers.image.revision"}}')
if [[ "$metadata" != "$platform $revision" ]]; then
  echo "Expected $platform $revision, found $metadata" >&2
  exit 1
fi

run=(docker run --rm --pull=never --network none --platform "$platform" --entrypoint node "$image")
"${run[@]}" -e '
  const assert = require("node:assert/strict");
  const [platform, revision, version] = process.argv.slice(1);
  const arch = process.arch === "x64" ? "amd64" : process.arch;
  assert.equal(process.platform + "/" + arch, platform);
  assert.equal(require("node:fs").readFileSync("/app/REVISION", "utf8").trim(), revision);
  assert.equal(require("./package.json").version, version);
  console.log("Verified", platform, revision, version);
' "$platform" "$revision" "$version"

for check in check-pi-resolution smoke smoke-notifications smoke-inspection-incidents; do
  "${run[@]}" "scripts/$check.mjs"
done
