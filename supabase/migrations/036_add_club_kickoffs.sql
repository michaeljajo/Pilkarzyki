-- =====================================================================
-- Migration 036: Kick-off times per club, for per-manager lineup deadlines
--
-- A manager's lineup freezes when the first match involving a club of any
-- player he owns kicks off, or at gameweeks.lock_date, whichever is earlier.
-- That needs kick-off times that survive an outage of the feeds they come
-- from, so they are stored here and refreshed by src/lib/club-kickoffs.ts.
--
-- Only matches between a gameweek's start_date and lock_date are stored;
-- later ones cannot bring a deadline forward. `club` is spelled as in
-- players.club.
--
-- Written and read by the server only: RLS is on with no policies.
--
-- Idempotent.
-- =====================================================================

CREATE TABLE IF NOT EXISTS gameweek_club_kickoffs (
    gameweek_id UUID NOT NULL REFERENCES gameweeks(id) ON DELETE CASCADE,
    club TEXT NOT NULL,
    kickoff TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (gameweek_id, club)
);

ALTER TABLE gameweek_club_kickoffs ENABLE ROW LEVEL SECURITY;

-- When the feeds were last asked, so requests do not repeat the work.
ALTER TABLE gameweeks ADD COLUMN IF NOT EXISTS kickoffs_checked_at TIMESTAMPTZ;

COMMENT ON TABLE gameweek_club_kickoffs IS
'First kick-off of each club between a gameweek''s start_date and lock_date. Drives per-manager lineup deadlines.';
COMMENT ON COLUMN gameweeks.kickoffs_checked_at IS
'Last attempt to refresh gameweek_club_kickoffs for this gameweek.';
