-- Rollback 042 (clubs created through it stay: they are ordinary clubs).
DROP FUNCTION IF EXISTS public.create_club(text, text);
