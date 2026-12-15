-- =====================================================================
-- Migration 039: Opponent and venue of each club's next match
--
-- Player jerseys show the club's first match of the gameweek: opponent, home
-- or away, and kick-off. The kick-off is already stored (036); this adds the
-- rest to the same row.
--
-- The stored window grows with it: matches are now kept up to the gameweek's
-- end_date, the window goals count in, instead of lock_date. Lineup deadlines
-- do not change, because they ignore kick-offs later than lock_date.
--
-- Apply BEFORE deploying the code that uses it. Idempotent.
-- =====================================================================

ALTER TABLE gameweek_club_kickoffs ADD COLUMN IF NOT EXISTS opponent TEXT;
ALTER TABLE gameweek_club_kickoffs ADD COLUMN IF NOT EXISTS is_home BOOLEAN;

-- kickoffs_checked_at is set before the feeds are asked, so it cannot tell "the
-- club has no match" from "the feed did not answer". This can: a feed is added
-- once its matches for the whole gameweek have been stored.
ALTER TABLE gameweeks ADD COLUMN IF NOT EXISTS match_feeds_loaded TEXT[] NOT NULL DEFAULT '{}';

COMMENT ON TABLE gameweek_club_kickoffs IS
'First match of each club between a gameweek''s start_date and end_date. Drives per-manager lineup deadlines and the next match shown on player jerseys.';
COMMENT ON COLUMN gameweek_club_kickoffs.opponent IS
'Opponent, spelled as in players.club when it is one of our clubs. NULL in rows older than migration 039.';
COMMENT ON COLUMN gameweek_club_kickoffs.is_home IS
'Whether the club plays at home. NULL in rows older than migration 039.';
COMMENT ON COLUMN gameweeks.match_feeds_loaded IS
'Feeds (espn, livescore) whose matches up to end_date are stored. A club without a row has no match only if its feed is listed here.';
