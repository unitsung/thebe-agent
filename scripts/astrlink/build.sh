#!/usr/bin/env bash
# Build the optional CPU filter for the architecture of this Docker host.
set -euo pipefail
target=${1:?usage: bash scripts/astrlink/build.sh NEW_DIRECTORY}
test ! -e "$target"
src=$(cd "$(dirname "$0")" && pwd)
build=$(mktemp -d)
trap 'rm -rf "$build"' EXIT
rev=c5d18c5fb4f808b0504abdbfb57c1d018c2d386d
model=7216b6a3b897ef903d4b1ba367ae6fb95b0fa5e4
git init -q "$build/source"
(
  cd "$build/source"
  git remote add origin https://github.com/yetone/magpie.git
  git sparse-checkout set --cone internal/pii/guard internal/shelf
  git fetch --depth 1 --filter=blob:none origin "$rev"
  git checkout --quiet --detach "$rev"
  mkdir -p cmd/thebe-guard
  cp "$src/main.go" cmd/thebe-guard/
)
mkdir "$build/assets"
docker run --rm -e GOMAXPROCS=2 -e CGO_ENABLED=0 -v "$build/source:/src" \
  -v "$build/assets:/out" -w /src "${GO_IMAGE:-golang:1.27.5-alpine}" \
  go build -mod=readonly -trimpath -ldflags="-s -w" -o /out/thebe-guard ./cmd/thebe-guard
cp "$build/source/LICENSE" "$build/assets/LICENSE.magpie"
(
  cd "$build/assets"
  base="https://huggingface.co/QuantumNous/astrlink-guard/resolve/$model"
  for file in tokenizer.json model_int8.onnx model_int8.onnx_data; do
    curl -4fsSL --retry 2 --retry-all-errors "$base/int8/$file" -o "$file"
  done
  sha256sum -c <<'CHECKS'
0a070d3113615e33ba3b84d6bd486f663a377c04c4b056e7381732179f51832a  model_int8.onnx
0ba34216ceead01e0ae2dfd8e46d52b67e7aee80b04f722d9b758613a91c0067  model_int8.onnx_data
0cf3b235ef125658015a6c8026a5fe6f28088bf825101a990ec18a10200feef4  tokenizer.json
CHECKS
  curl -4fsSL --retry 2 --retry-all-errors "$base/LICENSE" -o LICENSE.astrlink
)
mv -T "$build/assets" "$target"
