#!/bin/bash
# Render the same pages with the live generators (fresh origin/main, throwaway worktree) and with v3, then compare.
#   bash scripts/v3/parity-run.sh "759,695" "3736,6" ["NLD,DEU" "Delft,Lisbon"]
set -euo pipefail
CLUBS="$1"; STICKERS="$2"; COUNTRIES="${3:-}"; CITIES="${4:-}"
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
  for id in ${STICKERS//,/ }; do STICKER_PAGE_ONLY=1 node generate-single-sticker.js "$id" > /dev/null; done
  [ -n "$COUNTRIES" ] && node regenerate-country-pages.js > /dev/null
  [ -n "$CITIES" ] && node generate-city-pages.js > /dev/null
  [ -n "${HOME_PAGE:-}" ] && node generate-static-pages.js --homepage-only > /dev/null
  true )
( cd "$REPO" && node scripts/v3/preview.js --clubs "$CLUBS" --stickers "$STICKERS" ${COUNTRIES:+--countries "$COUNTRIES"} ${CITIES:+--cities "$CITIES"} ${HOME_PAGE:+--home} > /dev/null )
SLUGS=$(cd "$REPO" && node -e "import('./scripts/seo-helpers.js').then(m => console.log(process.argv[1].split(',').filter(Boolean).map(m.cityToSlug).join(',')))" "$CITIES")
ONLY="$CLUBS;$STICKERS;$COUNTRIES;$SLUGS" node "$REPO/scripts/v3/seo-parity.js" "$WT" "$REPO/preview-v3"
