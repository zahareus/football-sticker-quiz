# Collections of the virtual authors (01.12.2026)

62 public collections, 2–3 per virtual author, built from each author's own approved stickers (`plan.py`: name,
emoji, description, SQL rule over club / club country / city). Applied once with `apply.py` (one transaction, skips a
name the author already has, checks that no collection is empty), then sizes varied to 22–40 newest where the rule
hit the 40 cap. Result: 62 collections, 1801 items, created_at spread 09.09–16.11.2026.

- Dry run (counts only): `source ~/.config/stickerhunt_supabase.env && python3 count.py`
- Umlauts in club names are stored decomposed (o + combining mark): match them with `.{1,2}`, not `[oö]`.
- Undo: `DELETE FROM collections WHERE owner_id IN (SELECT user_id FROM virtual_authors) AND created_at < '2026-11-17';`
  (items go with them, ON DELETE CASCADE). Victor edits icons and descriptions on the collection pages (Act as).
