# StickerHunt Commands

## Page Generation

One canonical generator per page type (iron rule 1 in `CLAUDE.md`).

```bash
cd "/Users/victorzakharchenko/Claude Code/products/stickerhunt/scripts"

# Install dependencies (first time)
npm install

# One sticker page (canonical). STICKER_PAGE_ONLY=1 skips the related club /
# country / nav rebuilds, which is what makes bulk runs safe to parallelise.
node generate-single-sticker.js <sticker_id>
STICKER_PAGE_ONLY=1 node generate-single-sticker.js <sticker_id>

# Club pages (canonical) — comma-separated ids; also refreshes their countries
node regenerate-club-pages.js 1175,1183

# Country pages (canonical) — takes no arguments, rebuilds every country
node regenerate-country-pages.js

# City pages (canonical) — takes no arguments, rebuilds every city
node generate-city-pages.js

# Homepage, /identify/, /collections/, blog, sitemaps
node generate-static-pages.js --homepage-only
```

## Blog

A post is one file `content/blog/<slug>.md` (slug: lowercase letters, digits, hyphens; it becomes `/blog/<slug>.html`).

```
---
title: The door that was always closed
lead: One line under the title; also the meta description unless "description:" is set.
date: 2026-12-14
author: Victor Z.
cover: 5297
cover_alt: Optional alt text of the cover photo
draft: true
---
A paragraph. Blank line between paragraphs. [Links](/clubs/1364.html), **bold**, *italic*.

## A heading inside the post

::: stickers 5299 5298 5293 | Caption under the strip (optional)
```

- `cover` = id of an approved sticker. It is the big square photo under the title, the tile in lists, and the source of "In this post" (the sticker, its club, city, country and hunter with counts).
- `::: stickers <ids> | caption` on its own line = a strip of sticker tiles, three in a row. Any approved ids; an unknown or unapproved id stops the run (no half pages).
- `draft: true` = not built. Remove the line to publish.
- **Scheduled post:** a future `date` + `time` (Europe/Madrid) = checked but not built until then. The slot: `announce_blog_post.py --slot`, i.e. the next free Tue/Fri, `time: 18:00`. Commit `content/blog/<slug>.md` and the photos now. At 18:01 n8n pokes `vercel-deploy.yml` (its own cron, every 4-9 hours, is the backup): `scripts/blog-due.js` finds the post, a page run builds it with the home page and the sitemaps, the deploy goes out, then the announcement. Not live after 3 hours = Telegram alert. The repo is public: the text is readable on GitHub before the date.
- `announce: <English text, one line, ≤255 characters>` = post it on Threads + Instagram (X through the bridge) as soon as the page answers 200. No line, no announcement.
- **Taking a scheduled post back:** delete the `.md` or set `draft: true`. Before reverting the scheduling code do this first: the old code publishes a future post at once.
- Preview locally: `node scripts/generate-blog.js --out preview-v3` (then open `preview-v3/blog/`; `preview-v3/` is gitignored).
- Turning on (once): uncomment the `generate-blog.js` line in `generate-static-pages.js` (`--homepage-only` branch) and add a Blog link to the footer. Home block (three newest posts between Help identify and Newest): `BLOG_ON_HOME = true` in `scripts/v3/build.js`.

### Announcing a post (Threads + Instagram, X via the bridge)

Normally automatic, from the `announce:` line (above). By hand, after the post is live, one Zernio post per blog post: English text ≤255 chars (X counts the link as 23), the story itself, never mention the sticker (it is only the illustration); image = the cover sticker's original jpeg.

```bash
source ~/.config/zernio.env && python3 scripts/announce_blog_post.py <slug> "<text>" --dry-run   # check
source ~/.config/zernio.env && python3 scripts/announce_blog_post.py <slug> "<text>"             # next free Tue/Fri 18:00 Madrid
source ~/.config/zernio.env && python3 scripts/announce_blog_post.py <slug> "<text>" --now       # right away
```

The n8n bridge `piiy3pq16pWYa6rY` copies the Threads post to the StickerHunting X account through Buffer (check the `buffer_queue` row `zernio:<post id>` = `sent`). A slug that is already scheduled or published is refused.

## Image Optimization

```bash
cd "/Users/victorzakharchenko/Claude Code/products/stickerhunt/scripts"

# Dry run (preview what will be optimized)
npm run optimize:dry

# Optimize all images
npm run optimize
```

Note: full optimization takes 30-60 minutes for all stickers.

## Git Workflow

```bash
cd "/Users/victorzakharchenko/Claude Code/products/stickerhunt"

git add stickers/ clubs/ countries/ cities/ sitemap*.xml
git commit -m "Regenerate static pages"
git push
```

## Testing

```bash
cd "/Users/victorzakharchenko/Claude Code/products/stickerhunt/scripts"

# Run all 53 generator tests
node test-generators.js
```

Run after ANY generator change.

## Uploading stickers

- **Now:** `/add.html` → pending → approve in `/admin.html` (approve-sticker builds the pages). No social post per sticker; social media = blog announcements only (see "Announcing a post").
- **Retired 2026-12-21** (n8n webhooks deactivated, pages 308 → /add.html): single `upload.html` with "Post to media"; batch `upload-batch.html` — drop many JPEGs anywhere on the page, one row each (club + difficulty + EXIF geo), one "Upload all". On finish: one n8n webhook -> one generation run for the whole batch -> Telegram summary when done.

## GitHub Actions (remote)

Triggered by `approve-sticker` (owner approves in /admin.html), `change-club`, `edit-city` and the n8n club webhook/poller. Manual trigger (single or comma-list of IDs):

```bash
curl -X POST \
  -H "Authorization: token $GITHUB_PAT" \
  -H "Accept: application/vnd.github.v3+json" \
  https://api.github.com/repos/zahareus/football-sticker-quiz/dispatches \
  -d '{"event_type":"generate-sticker-pages","client_payload":{"sticker_ids":"123,124,125","club_ids":"27"}}'
```

Add `"notify":"true"` (plus `n_stickers`/`n_clubs`/`n_countries`) to the payload to get the Telegram summary at the end (this is what the batch uploader sends).

## Supabase Queries

```sql
-- Check sticker/club/country counts
SELECT 'stickers' as type, COUNT(*) as count FROM stickers
UNION ALL SELECT 'clubs', COUNT(*) FROM clubs
UNION ALL SELECT 'countries', COUNT(DISTINCT country) FROM clubs;
```
