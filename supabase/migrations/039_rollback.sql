-- Rollback of 039: the admin queue then cannot change difficulty (Approve with 2 or 3 shows an error).
DROP FUNCTION IF EXISTS public.set_pending_sticker_difficulty(bigint, smallint);
