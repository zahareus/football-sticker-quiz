-- Bodies of the 5 RPCs BEFORE 021 (2026-11-30), for exact rollback: run as is.

CREATE OR REPLACE FUNCTION public.get_battle_pair(p_session_id text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
    v_anchor RECORD;
    v_opponent RECORD;
    v_recent_stickers INTEGER[];
    v_recent_pairs TEXT[];
    v_mode INTEGER;
    v_pair_hash TEXT;
    v_attempts INTEGER := 0;
    v_all_stickers_count INTEGER;
    v_new_stickers_count INTEGER;
    v_force_new_sticker BOOLEAN := false;
BEGIN
    -- Get recent stickers/pairs for this session
    SELECT recent_sticker_ids, recent_pair_hashes
    INTO v_recent_stickers, v_recent_pairs
    FROM user_recent WHERE session_id = p_session_id;

    IF v_recent_stickers IS NULL THEN
        v_recent_stickers := '{}';
        v_recent_pairs := '{}';
    END IF;

    -- Count all active stickers and new stickers (games=0)
    SELECT COUNT(*) INTO v_all_stickers_count FROM stickers WHERE active = true;
    SELECT COUNT(*) INTO v_new_stickers_count FROM stickers WHERE active = true AND games = 0;

    -- With 40% probability, force selection of a new sticker if any exist
    -- This ensures new stickers get shown quickly
    IF v_new_stickers_count > 0 AND random() < 0.4 THEN
        v_force_new_sticker := true;
    END IF;

    -- ============================================================
    -- SELECT ANCHOR STICKER
    -- ============================================================

    IF v_force_new_sticker THEN
        -- Force select a new sticker (games=0)
        SELECT * INTO v_anchor FROM stickers
        WHERE active = true AND games = 0
        ORDER BY random()
        LIMIT 1;

        -- Log for debugging
        RAISE NOTICE 'Forced new sticker as anchor: %', v_anchor.id;
    ELSE
        -- Use improved weighted random selection
        -- Formula: random() * power(0.5, games / 8.0)
        -- This gives exponentially higher weight to stickers with fewer games
        -- - games=0:  weight multiplier = 1.0
        -- - games=8:  weight multiplier = 0.5
        -- - games=16: weight multiplier = 0.25
        -- - games=32: weight multiplier = 0.0625
        --
        -- Additionally, reduce weight by 80% if sticker is in recent list

        SELECT * INTO v_anchor FROM stickers
        WHERE active = true
        ORDER BY (
            random() * power(0.5, games / 8.0) *
            CASE WHEN id = ANY(v_recent_stickers) THEN 0.2 ELSE 1.0 END
        ) DESC
        LIMIT 1;
    END IF;

    -- If still null, no stickers available
    IF v_anchor IS NULL THEN
        RETURN json_build_object('error', 'No stickers available');
    END IF;

    -- ============================================================
    -- SELECT OPPONENT STICKER
    -- ============================================================

    -- Select mode: 40% close rating, 40% random, 20% extreme
    v_mode := floor(random() * 100);

    -- Check if we should prioritize a new sticker as opponent
    -- (but only if anchor is not new, to avoid two new stickers competing)
    IF v_new_stickers_count > 1 AND v_anchor.games > 0 AND random() < 0.3 THEN
        -- 30% chance to pair with a new sticker
        SELECT * INTO v_opponent FROM stickers
        WHERE active = true
          AND id != v_anchor.id
          AND games = 0
        ORDER BY random()
        LIMIT 1;

        RAISE NOTICE 'Selected new sticker as opponent: %', v_opponent.id;
    END IF;

    -- If no opponent yet, use normal selection logic
    IF v_opponent IS NULL THEN
        <<opponent_loop>>
        LOOP
            v_attempts := v_attempts + 1;
            EXIT opponent_loop WHEN v_attempts > 10;

            IF v_mode < 40 THEN
                -- Mode A: Close rating (±200 from anchor)
                -- Use weighted selection even for close rating matches
                SELECT * INTO v_opponent FROM stickers
                WHERE active = true
                  AND id != v_anchor.id
                  AND ABS(rating - v_anchor.rating) <= 200
                ORDER BY (
                    random() * power(0.5, games / 8.0) *
                    CASE WHEN id = ANY(v_recent_stickers) THEN 0.2 ELSE 1.0 END
                ) DESC
                LIMIT 1;

                -- Fallback: extend to ±400
                IF v_opponent IS NULL THEN
                    SELECT * INTO v_opponent FROM stickers
                    WHERE active = true
                      AND id != v_anchor.id
                      AND ABS(rating - v_anchor.rating) <= 400
                    ORDER BY (
                        random() * power(0.5, games / 8.0) *
                        CASE WHEN id = ANY(v_recent_stickers) THEN 0.2 ELSE 1.0 END
                    ) DESC
                    LIMIT 1;
                END IF;

            ELSIF v_mode < 80 THEN
                -- Mode B: Random opponent (weighted by games)
                SELECT * INTO v_opponent FROM stickers
                WHERE active = true
                  AND id != v_anchor.id
                ORDER BY (
                    random() * power(0.5, games / 8.0) *
                    CASE WHEN id = ANY(v_recent_stickers) THEN 0.2 ELSE 1.0 END
                ) DESC
                LIMIT 1;

            ELSE
                -- Mode C: Top vs Bottom (extreme matchups)
                -- Still apply weighting to ensure new stickers get chances
                IF v_anchor.rating > 1600 THEN
                    -- High rated anchor gets low rated opponent
                    SELECT * INTO v_opponent FROM stickers
                    WHERE active = true
                      AND id != v_anchor.id
                      AND rating < 1400
                    ORDER BY (
                        random() * power(0.5, games / 8.0) *
                        CASE WHEN id = ANY(v_recent_stickers) THEN 0.2 ELSE 1.0 END
                    ) DESC
                    LIMIT 1;
                ELSIF v_anchor.rating < 1400 THEN
                    -- Low rated anchor gets high rated opponent
                    SELECT * INTO v_opponent FROM stickers
                    WHERE active = true
                      AND id != v_anchor.id
                      AND rating > 1600
                    ORDER BY (
                        random() * power(0.5, games / 8.0) *
                        CASE WHEN id = ANY(v_recent_stickers) THEN 0.2 ELSE 1.0 END
                    ) DESC
                    LIMIT 1;
                ELSE
                    -- Middle rated: pick from extremes randomly
                    SELECT * INTO v_opponent FROM stickers
                    WHERE active = true
                      AND id != v_anchor.id
                      AND (rating > 1600 OR rating < 1400)
                    ORDER BY (
                        random() * power(0.5, games / 8.0) *
                        CASE WHEN id = ANY(v_recent_stickers) THEN 0.2 ELSE 1.0 END
                    ) DESC
                    LIMIT 1;
                END IF;
            END IF;

            -- Ultimate fallback: any sticker except anchor (with weighting)
            IF v_opponent IS NULL THEN
                SELECT * INTO v_opponent FROM stickers
                WHERE active = true AND id != v_anchor.id
                ORDER BY (
                    random() * power(0.5, games / 8.0) *
                    CASE WHEN id = ANY(v_recent_stickers) THEN 0.2 ELSE 1.0 END
                ) DESC
                LIMIT 1;
            END IF;

            -- Still no opponent (only 1 sticker in DB)
            IF v_opponent IS NULL THEN
                RETURN json_build_object('error', 'Not enough stickers for pairing');
            END IF;

            -- Check if this pair was recently shown
            v_pair_hash := LEAST(v_anchor.id, v_opponent.id) || ':' ||
                           GREATEST(v_anchor.id, v_opponent.id);

            -- Exit if pair is not in recent list, or if we've tried too many times
            EXIT opponent_loop WHEN NOT (v_pair_hash = ANY(v_recent_pairs)) OR v_attempts >= 10;

            -- If we're here, pair was recent, so nullify opponent and try again
            v_opponent := NULL;
        END LOOP;
    END IF;

    -- Update last_shown_at for both stickers
    UPDATE stickers SET last_shown_at = NOW()
    WHERE id IN (v_anchor.id, v_opponent.id);

    -- Generate pair hash for recent tracking
    v_pair_hash := LEAST(v_anchor.id, v_opponent.id) || ':' ||
                   GREATEST(v_anchor.id, v_opponent.id);

    -- Return the pair
    RETURN json_build_object(
        'sticker_a', json_build_object(
            'id', v_anchor.id,
            'image_url', v_anchor.image_url,
            'rating', v_anchor.rating,
            'games', v_anchor.games
        ),
        'sticker_b', json_build_object(
            'id', v_opponent.id,
            'image_url', v_opponent.image_url,
            'rating', v_opponent.rating,
            'games', v_opponent.games
        ),
        'pair_hash', v_pair_hash
    );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.get_sticker_rank(p_sticker_id integer)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
    v_sticker RECORD;
    v_rank INTEGER;
    v_total INTEGER;
BEGIN
    SELECT * INTO v_sticker FROM stickers WHERE id = p_sticker_id;

    IF v_sticker IS NULL THEN
        RETURN json_build_object('error', 'Sticker not found');
    END IF;

    SELECT COUNT(*) INTO v_total FROM stickers WHERE active = true;

    SELECT COUNT(*) + 1 INTO v_rank FROM stickers
    WHERE active = true AND rating > v_sticker.rating;

    RETURN json_build_object(
        'id', v_sticker.id,
        'rating', v_sticker.rating,
        'rank', v_rank,
        'total', v_total,
        'games', v_sticker.games,
        'wins', v_sticker.wins,
        'losses', v_sticker.losses
    );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.increment_sticker_views(ids integer[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    v_ids INTEGER[];
BEGIN
    IF ids IS NULL OR array_length(ids, 1) IS NULL THEN
        RETURN;
    END IF;

    -- A real page view batches a handful of ids; anything beyond that is abuse,
    -- so take the first 100 rather than rejecting (a partial count beats an error
    -- for a fire-and-forget analytics call).
    v_ids := ids[1:100];

    UPDATE public.stickers AS s
    SET view_count = LEAST(s.view_count + increments.increment_by, 2000000000)
    FROM (
        SELECT sticker_id, COUNT(*)::INTEGER AS increment_by
        FROM unnest(v_ids) AS sticker_id
        WHERE sticker_id IS NOT NULL
        GROUP BY sticker_id
    ) AS increments
    WHERE s.id = increments.sticker_id;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.record_quiz_answer(p_sticker_id integer, p_is_correct boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
BEGIN
    UPDATE stickers SET
        quiz_shown_count = COALESCE(quiz_shown_count, 0) + 1,
        quiz_correct_count = COALESCE(quiz_correct_count, 0) + 
            CASE WHEN p_is_correct THEN 1 ELSE 0 END
    WHERE id = p_sticker_id;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.submit_vote(p_session_id text, p_sticker_a_id integer, p_sticker_b_id integer, p_winner_id integer)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
    v_sticker_a RECORD;
    v_sticker_b RECORD;
    v_loser_id INTEGER;
    v_expected_a FLOAT;
    v_k_a INTEGER;
    v_k_b INTEGER;
    v_new_rating_a INTEGER;
    v_new_rating_b INTEGER;
    v_pair_hash TEXT;
BEGIN
    IF p_winner_id NOT IN (p_sticker_a_id, p_sticker_b_id) THEN
        RETURN json_build_object('ok', false, 'error', 'Invalid winner');
    END IF;

    IF p_sticker_a_id = p_sticker_b_id THEN
        RETURN json_build_object('ok', false, 'error', 'Stickers must be different');
    END IF;

    v_loser_id := CASE WHEN p_winner_id = p_sticker_a_id
                       THEN p_sticker_b_id ELSE p_sticker_a_id END;

    SELECT * INTO v_sticker_a FROM stickers
    WHERE id = p_sticker_a_id FOR UPDATE;

    SELECT * INTO v_sticker_b FROM stickers
    WHERE id = p_sticker_b_id FOR UPDATE;

    IF v_sticker_a IS NULL OR v_sticker_b IS NULL THEN
        RETURN json_build_object('ok', false, 'error', 'Sticker not found');
    END IF;

    v_k_a := CASE
        WHEN v_sticker_a.games < 10 THEN 40
        WHEN v_sticker_a.games < 30 THEN 20
        ELSE 10 END;

    v_k_b := CASE
        WHEN v_sticker_b.games < 10 THEN 40
        WHEN v_sticker_b.games < 30 THEN 20
        ELSE 10 END;

    v_expected_a := 1.0 / (1.0 + power(10,
        (v_sticker_b.rating - v_sticker_a.rating)::float / 400));

    IF p_winner_id = p_sticker_a_id THEN
        v_new_rating_a := v_sticker_a.rating + round(v_k_a * (1 - v_expected_a));
        v_new_rating_b := v_sticker_b.rating + round(v_k_b * (0 - (1 - v_expected_a)));
    ELSE
        v_new_rating_a := v_sticker_a.rating + round(v_k_a * (0 - v_expected_a));
        v_new_rating_b := v_sticker_b.rating + round(v_k_b * (1 - (1 - v_expected_a)));
    END IF;

    UPDATE stickers SET
        rating = v_new_rating_a,
        games = games + 1,
        wins = wins + CASE WHEN p_winner_id = p_sticker_a_id THEN 1 ELSE 0 END,
        losses = losses + CASE WHEN p_winner_id != p_sticker_a_id THEN 1 ELSE 0 END
    WHERE id = p_sticker_a_id;

    UPDATE stickers SET
        rating = v_new_rating_b,
        games = games + 1,
        wins = wins + CASE WHEN p_winner_id = p_sticker_b_id THEN 1 ELSE 0 END,
        losses = losses + CASE WHEN p_winner_id != p_sticker_b_id THEN 1 ELSE 0 END
    WHERE id = p_sticker_b_id;

    INSERT INTO votes (session_id, sticker_a_id, sticker_b_id, winner_id, loser_id,
                       rating_a_before, rating_b_before, rating_a_after, rating_b_after)
    VALUES (p_session_id, p_sticker_a_id, p_sticker_b_id, p_winner_id, v_loser_id,
            v_sticker_a.rating, v_sticker_b.rating, v_new_rating_a, v_new_rating_b);

    v_pair_hash := LEAST(p_sticker_a_id, p_sticker_b_id) || ':' ||
                   GREATEST(p_sticker_a_id, p_sticker_b_id);

    INSERT INTO user_recent (session_id, recent_sticker_ids, recent_pair_hashes, updated_at)
    VALUES (
        p_session_id,
        ARRAY[p_sticker_a_id, p_sticker_b_id],
        ARRAY[v_pair_hash],
        NOW()
    )
    ON CONFLICT (session_id) DO UPDATE SET
        recent_sticker_ids = (
            SELECT array_agg(x) FROM (
                SELECT unnest(ARRAY[p_sticker_a_id, p_sticker_b_id] ||
                              user_recent.recent_sticker_ids)
                LIMIT 12
            ) t(x)
        ),
        recent_pair_hashes = (
            SELECT array_agg(x) FROM (
                SELECT unnest(ARRAY[v_pair_hash] || user_recent.recent_pair_hashes)
                LIMIT 30
            ) t(x)
        ),
        updated_at = NOW();

    RETURN json_build_object(
        'ok', true,
        'winner', json_build_object(
            'id', p_winner_id,
            'rating_before', CASE WHEN p_winner_id = p_sticker_a_id
                             THEN v_sticker_a.rating ELSE v_sticker_b.rating END,
            'rating_after', CASE WHEN p_winner_id = p_sticker_a_id
                            THEN v_new_rating_a ELSE v_new_rating_b END
        ),
        'loser', json_build_object(
            'id', v_loser_id,
            'rating_before', CASE WHEN v_loser_id = p_sticker_a_id
                             THEN v_sticker_a.rating ELSE v_sticker_b.rating END,
            'rating_after', CASE WHEN v_loser_id = p_sticker_a_id
                            THEN v_new_rating_a ELSE v_new_rating_b END
        )
    );
END;
$function$
;
