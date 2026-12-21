# Backlog

Deferred items with context. A major functional + visual overhaul is planned
(new options, new features, new visual style) — everything here is minor
against that backdrop; pick these up during or after the overhaul touches
the same area.

## Brand — done 01.12

- Animated sticker logo (`logo.webp`, 10 s cycle, `scripts/v3/build-logo.py`) + black-S favicon + apple-touch-icon (7277d21b1).

## Game pages (Victor 01.12: in the backlog, one at a time)

- Done 01.12: `/stickerstat.html` is an owner-only v3 page (noindex, avatar menu); `/leaderboard.html` hidden (noindex,
  no links, out of the sitemaps; no scores since 27.07); quizzes unlinked from the site until they are redone.
- **22.12.2026 (Victor, after SEO cycle 21.12): quiz off, battle + rating out of the index.**
  - `/quiz.html`: temporary redirect 307 → `/` in `vercel.json` (file kept; no quiz score since 27.07). Out of both sitemaps
    (`generate-sitemaps.js`, `api/sitemap.xml.js`). Monitor checks it as an old redirected URL; quiz e2e specs skipped.
  - `/battle.html`, `/rating.html`: still work for players (battle: 996 votes in 30 days on 21.12), but `noindex, follow`
    and out of both sitemaps.
  - `/leaderboard.html` (noindex since 01.12) still links to the quiz, so a click lands on the home page.
  - Dead code that still says "play the quiz": `generate-single-sticker.js:225`, `regenerate-club-pages.js:131` (v2 paths, not rendered).
  - **TODO — decide what each game becomes:** quiz (redo in v3 with `/quizzes/` hub, or drop for good; then 404/410 or
    a permanent redirect instead of the 307), battle (reskin into v3 and decide whether it should be indexed),
    rating (Battle's results; index or not), leaderboard (drop or tie to a new quiz). Baseline before deciding:
    GSC clicks/impressions of the three URLs over 90 days.
- **Quizzes:** redo separately (new look, `/quizzes/` hub already sketched in `templates/v3/quizzes.html`, not built).
  Re-link from About/home when it is back.
- **Battle + Rating:** reskin into the v3 shell without touching the game logic. Battle is the only live game
  (312 votes / 209 sessions in 30 d on 01.12). Rating = Battle's results; no thumbnails yet (that would be new work).

## Security (after 3.0 launch)

- **Close public read of `profiles.can_upload` / `can_edit`** (SPEC 009 planned it for the 3.0 launch; deferred by Victor 01.12).
  Today anyone can read who holds them (1 profile: the owner), nothing else leaks. Not a plain `REVOKE SELECT (can_*)`:
  5 RLS policies read these columns as the invoker and would fail with permission denied, breaking owner uploads
  (Storage "Users with can_upload can upload files", crest upload on club pages) and the club/sticker editor policies:
  `stickers` "Users with can_upload can insert stickers", "Allow editors to update stickers"; `clubs` "Allow editors to
  update clubs", "Allow insert for editors". Plan (migration 033): SECURITY DEFINER helpers `public.can_upload_me()` /
  `public.can_edit_me()`, rewrite the 5 policies to use them, then revoke column SELECT from anon/authenticated.
  `api/enrich-club.js` reads `can_upload` with the user token: switch it to the helper (its only caller `club-create.html`
  redirects to /add.html). Premortem agent + owner test (crest upload, Add a sticker, Act as) + `/claude-security` scan.

- **After 030 (owner review), premortem 01.12:** `/s.html` withdraw uses the page-wide Act as, so a sticker added
  "as" another virtual author cannot be withdrawn there (use Reject in /admin.html); `reconcile-stickers.js` looks back
  7 days by `created_at` (approve within a week, or switch it to `approved_at`); the owner gets an "approved" notification
  for their own stickers (noise).

## Upload UX (after 3.0)

- **Dither reveal while a sticker uploads** (idea 01.12.2026, Victor). Reference:
  https://x.com/AadiChowdhury7/status/2126866236231266504 ("upload progress, but you
  watch the photo arrive"; component "Dither upload" on chatcn.dev). The chosen photo
  shows as a one-bit ordered (Bayer) dither and turns into the full photo as the upload
  progresses. chatcn is React + shadcn + Tailwind, so not installable here: write it in
  vanilla JS on a `<canvas>` in `js/v3-add.js` (~60-80 lines), drawn from the local file,
  no server round trip. Monochrome dither fits DESIGN.md ink-on-paper.
  Real progress needs the Storage upload via `XMLHttpRequest` (`upload.onprogress`):
  supabase-js `storage.upload` reports none; fallback is a time-based reveal.
  Respect `prefers-reduced-motion` (show the photo, plain progress bar).
  When: together with opening submissions to members (027 keeps /add.html owner-only).

## From the 2026-08-15 audit (all verified, deliberately deferred)

- **Corpus healing: 2352/4386 sticker pages miss the "Similar from country" block.**
  Root cause fixed (`d925ccae6` — prev-regeneration now passes all 7 args), so
  no page degrades anymore; old pages stay stripped until regenerated.
  Plan when picked up: local batches of 200–300 via `regenerate-stickers-batch.js`,
  one commit per batch, outside upload hours. NOT via GHA (blocks the
  `generate-pages` concurrency group for 2+ hours). If the overhaul regenerates
  the corpus anyway (new visual style will), this heals for free — prefer that.
- TTR percentile compares against the classic Easy pool instead of its own
  (`script.js:1893`; TTR scores save with `difficulty=null` but query `.eq(1)`).
- `getPercentileRank` has no limit → silently truncates at PostgREST's 1000-row
  cap once a difficulty pool grows past it (352 rows today). Fix: count-based
  `.gt(score)` + `head:true` like `getRankForTimeframe`.
- Batch upload UI claims "sent for generation / Telegram will arrive" even when
  the n8n webhook call failed (`upload-batch.js:565-600`); single-upload path
  surfaces the failure — port that half back.
- Single upload: submit isn't gated on EXIF/geocode completion when replacing
  a file — narrow race that saves a sticker without GPS/location
  (`upload.js:254-444`; batch path awaits `geocodeChain`, single should too).
- `upload.js:228` injects `club.name` raw into a `data-name` attribute —
  add `escapeAttr` like `upload-batch.js:309` (latent: no quoted names in DB today).
- No sync test for the triplicated country dictionaries (iron rule 6) —
  ~20-line test asserting seo-helpers' code set ⊆ catalogue.js + stickerstat.js.
- No runtime interlock on full-mode `generate-static-pages.js` (iron rule 1) —
  3-line refusal unless `--homepage-only`/`--test`/`FORCE_FULL_GENERATE=1`.
- `og:image`/`twitter:image` on city pages carry raw `%2F` Supabase URLs
  (work fine, cosmetic split identity) — normalize via `toLocalImgAbs` if touched.
- supabase-js loaded from jsdelivr CDN without SRI (leaflet already has it).

## Upload pipeline — one decision still open (16.08.2026)

- **`reconcile-stickers.yml` shares the `generate-pages` concurrency group and
  evicts uploads.** GitHub keeps one running plus one pending run per group; a
  third arrival drops the pending one. The reconcile cron enters that queue every
  15 minutes, so an upload dispatch waiting there is what gets discarded — the
  mechanism meant to heal lost runs is also a steady producer of them. This is
  how stickers 4320 and 4414 ended up orphaned on 15.08.

  Options considered, none applied yet:
  - **Own concurrency group for reconcile** — one line, stops the eviction, but
    lets two jobs push to `main` at once. The rebase-retry in the push step was
    written for a rare race (five prod failures on 2026-05-23), not for routine
    parallelism. Trading a tamed risk for an untamed one.
  - **Run reconcile hourly instead of every 15 minutes** — four times fewer
    evictions, no new risk, but it dilutes the cause rather than removing it and
    a genuinely lost page waits up to an hour.
  - **Skip the reconcile run when a generation run is active** (query the Actions
    API first, exit quietly) — removes the cause without parallel pushes, at the
    cost of more code and a dependency on the API inside the workflow.
  - **Leave it.** Since 16.08 reconcile also detects missing club links, so an
    evicted run self-heals within 15 minutes; images heal every 5 minutes; and the
    batch uploader retries. An eviction now means "page appears a few minutes
    later", not "sticker lost".

  Recommendation on 16.08 was leave-it plus the hourly interval if it recurs;
  the own-group option is the one NOT to reach for first.

## Security follow-ups (from CLAUDE-SECURITY-20260815-200225)

- **Votes are not bound to a served pair** (F9/F15). Investigated 16.08, decided
  NOT to build for now — the measurement that would justify it is already
  available for free. Across all 3392 votes: 1130 sessions, 3.1 votes each on
  average, busiest session 581 votes spread over 127 hours and 2 days, peak 29
  votes in a minute (one per two seconds — reachable by hand), and **zero**
  sessions sustaining more than 30 votes/minute. That is a human playing a lot,
  not a script.

  Two premortems shaped the design if it is ever needed. Do NOT use a separate
  served-pairs table: every anonymous pair request would become an insert.
  Use a `served_pairs TEXT[]` column on `user_recent`, keep ~10 hashes (built
  with the existing `LEAST(a,b) || ':' || GREATEST(a,b)`, same as `002:212`),
  because `battle.js:170` prefetches the next pair before the current vote
  lands — a one-pair window would reject nearly every honest vote.

  The reason it was not shipped as a harmless log-only phase: it moves a WRITE
  onto `get_battle_pair`, which today only reads and therefore cannot fail. With
  a write it can hit the `user_recent_session_id_shape` constraint from 007, a
  lock wait, or a genuine deadlock — the prefetch overlaps an in-flight
  `submit_vote`, one side holding `user_recent` and waiting on `stickers` while
  the other holds the reverse. The player would see an error instead of a pair,
  and `battle.js:286` shows nothing at all when a vote fails. Risking the game
  for a counter that blocks nobody is the wrong trade.

  If picked up: write strictly AFTER `UPDATE stickers SET last_shown_at` so both
  functions take locks in the same order; wrap the write in
  `EXCEPTION WHEN OTHERS THEN NULL`; `UPDATE`-only, never `INSERT`, or anonymous
  pair requests start creating rows and reopen F32 through another door; dump
  the live `pg_get_functiondef('get_battle_pair')` first, since the migration
  files are not proof of what runs in production.
- **`new-trigger-regeneration` can be triggered by any signed-in account.** The
  Edge Function holds a GITHUB_TOKEN with dispatch rights and only requires a
  valid JWT — not `can_upload`. Since ids are now normalised to digits the worst
  case is a spurious regeneration run, so this is an observation, not a hole.
  (Checked 16.08: it does `.join(',')`, so it does NOT send the array-shaped
  payload an earlier review suspected — that concern is closed.)
- **`optimize-image` is not deployed at all.** Only `trigger-regeneration` exists
  in the project; the hardening committed 16.08 is future-proofing. Nothing to
  configure, and no secret to set, unless the function is ever deployed — at
  which point it needs `OPTIMIZE_IMAGE_WEBHOOK_SECRET` plus the matching
  `x-webhook-secret` header on whatever calls it.
- The three sibling workflows with `github.event.inputs.days` in `run:`
  (`reconcile-images.yml:48`, `reconcile-stickers.yml:53`,
  `backfill-images.yml:49`) — `workflow_dispatch` only, so the value comes from
  someone who already has repo write. Different trust boundary; low priority.

## Earlier deferred

- Club #865 "SC Harten" is likely a typo of Sport-Club **Herten** — renaming
  changes the page URL; awaiting Victor's call.
- ~905 pages with invisible junk in map popups — heal via city sweeps as
  uploads touch those cities (mass sweep cancelled 15.08: ~270 MB git cost).

- Open questions from the 2026-12-21 cleanup audit: see `docs/CLEANUP-OPEN-2026-12-21.md`.
