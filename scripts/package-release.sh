#!/usr/bin/env bash
# Run after npm ci and npm run build, from the repository root.
set -euo pipefail
version="${1:?provide a tag such as v1.2.0}"
[[ "$version" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || exit 2
for section in public login admin quiz; do
  test -s "internal/site/bundle/$section/index.html"
done
mkdir -p release
stage=$(mktemp -d release/stage.XXXXXXXX)
trap 'rm -rf -- "$stage"' EXIT
archive="kuruma-tutor-$version-linux.tar.gz"
mkdir -p "$stage/deploy"
cp .env.example README.md DEPLOY.md QUALITY.md "$stage/"
cp deploy/Caddyfile deploy/kuruma.service deploy/kuruma-quiz.conf deploy/kuruma-sheets-x509.conf \
  deploy/certificate-config.example.json deploy/google-sheets-x509.example.json "$stage/deploy/"
for arch in amd64 arm64; do
  mkdir -p "$stage/bin/$arch"
  CGO_ENABLED=0 GOOS=linux GOARCH="$arch" go build -trimpath -ldflags='-s -w' -o "$stage/bin/$arch/kuruma" ./cmd/kuruma
done
# Set executable bits explicitly, including when building under Git for Windows.
options=(--owner=0 --group=0 --numeric-owner --sort=name --mtime="@$(git log -1 --format=%ct)")
tar "${options[@]}" --mode=0755 -cf "$stage/linux.tar" -C "$stage" bin
tar "${options[@]}" --mode='u=rwX,go=rX' -rf "$stage/linux.tar" -C "$stage" deploy .env.example README.md DEPLOY.md QUALITY.md
gzip -n -c "$stage/linux.tar" > "release/$archive"
(
  cd release
  sha256sum --text "$archive" > SHA256SUMS
  sha256sum -c SHA256SUMS
)
