#!/bin/bash
# Render the same pages with the live generators (fresh origin/main, throwaway worktree) and with v3, then compare.
#   bash scripts/v3/parity-run.sh "759,695" "3736,6"
set -euo pipefail
CLUBS="$1"; STICKERS="$2"
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
WT="${TMPDIR:-/tmp}/sh-parity-main"
git -C "$REPO" fetch -q origin main
git -C "$REPO" worktree remove --force "$WT" 2>/dev/null || true
git -C "$REPO" worktree add -q --detach "$WT" origin/main
trap 'git -C "$REPO" worktree remove --force "$WT"' EXIT
ln -s "$REPO/node_modules" "$WT/node_modules"; ln -s "$REPO/scripts/node_modules" "$WT/scripts/node_modules"
cp "$REPO/scripts/.env" "$WT/scripts/.env"
( cd "$WT/scripts"
  node regenerate-club-pages.js "$CLUBS" > /dev/null
  for id in ${STICKERS//,/ }; do STICKER_PAGE_ONLY=1 node generate-single-sticker.js "$id" > /dev/null; done )
( cd "$REPO" && node scripts/v3/preview.js --clubs "$CLUBS" --stickers "$STICKERS" > /dev/null )
node "$REPO/scripts/v3/seo-parity.js" "$WT" "$REPO/preview-v3"
