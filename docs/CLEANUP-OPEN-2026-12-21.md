# Прибирання після аудиту 21.12.2026: відкриті питання

Очевидне зроблено (див. git log 21.12: .vercelignore, мертві аплоадери, лінки на редиректи, доки, n8n «SH club updated», злиті гілки).
Тут лише те, що потребує рішення Віктора або окремої безпечної процедури.

## Безпека
- [ ] **Edge Function `supabase-functions-new-trigger-regeneration`**: викликає будь-який залогінений акаунт → спам GitHub-генерацією. Живий фолбек `approve-sticker` (pages_not_generated) і міграції 022. Код лише в Supabase (v8, 08.01.2026), у репо його нема. Пропозиція: забрати код у `supabase/functions/`, додати перевірку `rpc/is_owner` (патерн approve-sticker:56), задеплоїти. Потребує `/claude-security` scan changes (викликає Віктор).
- [ ] **SECURITY DEFINER-функції, що виконує `anon`** (advisor): `notify_club_changed`, `page_jobs_due`, `can_edit_me`, `can_upload_me`, `follower_count`, `owner_sees_virtual` та ін. Перевірити кожну, `REVOKE EXECUTE ... FROM anon` там, де anon не потрібен (page_jobs_due кличе n8n poller — з яким ключем?). Міграція + premortem + /claude-security.
- [ ] **5 функцій без `search_path`**: get_battle_pair, get_percentile_rank, get_sticker_rank, submit_vote, record_quiz_answer.
- [ ] **IFTTT-ключ** зашитий у неактивному n8n «StickerHunt X Bridge (Zernio→IFTTT→X)» `VbqPCSU3CSABlzmw` — відкликати в IFTTT (робиш ти).
- [ ] **Leaked-password protection** у Supabase Auth вимкнено — увімкнути?
- [ ] «SH club changed (webhook)» `NYYH4Oqul9f5g7jw` — вебхук без auth (шлях-UUID як секрет). Живий, потрібний. Прийнятно чи додати секрет-заголовок у тригер 004?

## Продукт
- [ ] **quiz.html, rating.html, battle.html** — старий дизайн (style.css, shared.js, app-header), у сітмепі. Переносити на v3 чи лишити? Лінки на редиректи вже виправлено.
- [ ] **leaderboard.html, stickerstat.html** — noindex, на них ніхто не посилається. Потрібні?
- [ ] **llms.txt** — цифра «3,600+ stickers from 700+ clubs» застаріла; оновити на актуальні (або прибрати цифри).
- [ ] **catalogue.html/catalogue.js, clubs.html/clubs-page.js, map.html/map.js** — сторінки редиректяться, але генератори (generate-static-pages, generate-sitemaps, scripts/v3/pages.js, старі шаблони) ще містять ці URL. Прибрати з генераторів і видалити файли — окремий прохід.
- [ ] Чи потрібні старі шаблони `templates/{sticker,club,country,index}-page.html` (досі читаються генераторами) і `templates/club-page.html` з викликом trigger-regeneration (живі club-сторінки вже v3).

## Репо / дані
- [ ] **Незлиті гілки**: `redesign-v4` (є `fix(seo): preserve sitemap lastmod…` — чи вже в main?), `impeccable-redesign`, `ds-v3-clean`, `v3-sticker-text` (1 коміт SEO-тексту стікера; вебхук при мерджі НЕ повернеться — v3-add.js у гілці не змінювався), `origin/claude/static-html-migration-rewrites-F0Y0M` та ще 3 `origin/claude/*`.
- [ ] **Кореневі звіти**: BATTLE_PAIRING_ANALYSIS.md, SEO_MONITORING.md, SEO_STRATEGY.md, STATIC-PAGES.md, seo-improvements.md, analyze_sticker_stats.sql, seo-reports/*.pdf — історія чи архів? (з деплою вже прибрані .vercelignore)
- [ ] **Одноразові скрипти**: scripts/perf-async-fonts-css.js, perf-critical-css-images.js, backfill-cache-control.js, build-010-seed.js, scripts/v3/{check-redirects.mjs,layout-check.cjs,parity-run.sh,seed-virtual-authors.mjs,crests_uploaded.json}, scripts/overnight-regen.sh. Лишити як довідку чи прибрати?
- [ ] **Колонка `profiles.can_upload` + RPC `can_upload_me`** — після owners/pending читається лише видаленими аплоадерами і політиками. Перевірити RLS, що її читають, тоді drop (міграція).
- [ ] **Розширення `hypopg`, `index_advisor` у public** — залишки діагностики? drop.
- [ ] **`supabase/functions/optimize-image`** є в репо, але не задеплоєна — потрібна?
- [ ] **Неактивні n8n SH-воркфлоу** — заархівувати: SH uploader `asho1IDuWenZEL94`, SH uploader SOLID `zZBsWJbdTGGi4Y77`, SH supabase 2 postiz `2aMydoOPMZ3Oz0yC`, X Bridge `VbqPCSU3CSABlzmw` (після відкликання IFTTT-ключа), а також щойно деактивовані SH webhook poster `dGmModNhxarQFxjf`, SH batch reconcile `kpeWoT8qqyq0Gdrq`, SH club updated `2lqPfQ8GT16pXhBo`.
- [ ] **`generate-sticker-pages.yml`**: гілки «batch uploader notify» і «Alert on failure (single upload)» розраховані на payload старих аплоадерів — чи спрацьовують алерти для approve-sticker.
- [ ] **reconcile-stickers.yml**: вікно created_at 7 днів → approved_at (з памʼяті 3.0).
- [ ] Різні cache-bust `v3.css?v=` між типами сторінок — перегенерувати відстаючі типи при нагоді (стилі однакові).
- [ ] Локальне (не в git): backups-local/ (34 МБ), 14 тек CLAUDE-SECURITY-*, n8n-backup-*.json, zernio-queue-backup-*.json, cls-*.mjs — архівувати поза репо?
- [ ] `docs/WORKPLAN.md` (червень, «single source of truth») і `docs/HANDOFF-*.md` — застарілі; оновити чи позначити історією.
