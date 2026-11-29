-- Rolls back migration 023 (The Pipeline Challenge). Removes the one function it added.
-- Nothing else was created or changed by 023, so nothing else needs undoing.
drop function if exists public.pipeline_challenge_leaderboard();
