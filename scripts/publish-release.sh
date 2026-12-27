#!/usr/bin/env bash
# GitHub Actions runs this on tested main commits only.
set -euo pipefail
tag="v$VERSION"
git fetch origin main --tags
git merge-base --is-ancestor "$GITHUB_SHA" origin/main
current=$(git show origin/main:package.json | jq -r .version)
[[ "$VERSION" == "$current" ]] || { echo "Superseded by main ($current); refusing to change latest"; exit 1; }
if git rev-parse --verify -q "refs/tags/$tag" >/dev/null; then
  # A rerun may start from a later index-only commit; never retag or rebuild changed source.
  if ! git diff --quiet "$tag" "$GITHUB_SHA" -- . ':(exclude)index.json'; then echo 'Existing tag points at different source'; exit 1; fi
  git checkout --detach "$tag"
else
  previous=$(git show origin/main:index.json | jq -r '.plugins[0].versions[0].version')
  [[ "$previous" != "$VERSION" && "$(printf '%s\n' "$previous" "$VERSION" | sort -V | tail -1)" == "$VERSION" ]] || { echo 'Expected an increased version'; exit 1; }
  git tag "$tag" "$GITHUB_SHA"
  git push origin "refs/tags/$tag"
fi
out=$(mktemp -d)
pkg="local-coord-bus-$VERSION.tgz"
npm pack --ignore-scripts --pack-destination "$out"
cp "$out/$pkg" "$out/local-coord-bus.tgz"
sum=$(sha256sum "$out/$pkg" | cut -d' ' -f1)
if ! gh release view "$tag" --json isDraft >/dev/null 2>&1; then
  gh release create "$tag" --verify-tag --draft --title "DSH会话联合插件 $tag" --generate-notes
fi
for file in "$pkg" local-coord-bus.tgz; do
  stored=$(gh release view "$tag" --json assets --jq ".assets[] | select(.name == \"$file\") | .digest")
  if [[ -z "$stored" ]]; then gh release upload "$tag" "$out/$file"; elif [[ "$stored" != "sha256:$sum" ]]; then echo "Refusing to replace differing $file"; exit 1; fi
done
# Verify both uploaded byte streams before publishing or committing the index.
mkdir "$out/verify"
gh release download "$tag" --dir "$out/verify" --pattern '*.tgz'
cmp "$out/$pkg" "$out/verify/$pkg"
cmp "$out/$pkg" "$out/verify/local-coord-bus.tgz"
if [[ "$(gh release view "$tag" --json isDraft --jq .isDraft)" == true ]]; then gh release edit "$tag" --draft=false --latest; fi
git fetch origin main
git checkout --detach origin/main
[[ "$(jq -r .version package.json)" == "$VERSION" ]]
mapfile -t older < <(jq -r --arg v "$VERSION" '.plugins[0].versions[] | select(.version != $v) | .source.commit' index.json)
node scripts/generate-market-index.mjs "$tag" "${older[@]}"
if ! git diff --quiet -- index.json; then
  git config user.name 'github-actions[bot]'
  git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
  git add index.json
  git commit -m "Publish DSH plugin index for $tag"
  git push origin HEAD:main
fi
