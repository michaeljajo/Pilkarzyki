-- =====================================================================
-- Migration 042: Leagues that start counting later in a gameweek
--
--   gameweeks.league_start_dates  by league code, the moment from which that
--                                 league's matches count, when later than
--                                 start_date. Earlier matches of the league
--                                 neither score nor set lineup deadlines.
--
-- WNC kolejka 16 starts on Tuesday 5 January 2027 for the English midweek
-- round. Serie A plays both midweek and at the weekend that week, and only
-- its weekend matches count: from Friday 8 January, 18:00 Warsaw.
--
-- Apply BEFORE deploying the code that uses it. Safe to re-run.
-- =====================================================================

BEGIN;

ALTER TABLE gameweeks
  ADD COLUMN IF NOT EXISTS league_start_dates JSONB NOT NULL DEFAULT '{}'
    CONSTRAINT gameweeks_league_start_dates_is_object CHECK (jsonb_typeof(league_start_dates) = 'object');

COMMENT ON COLUMN gameweeks.league_start_dates IS
'League code -> ISO time from which its matches count, when later than start_date. Example: {"ita.1": "2027-01-08T17:00:00Z"}.';

-- Kick-off times are looked up again, without the midweek Serie A matches.
UPDATE gameweeks
SET league_start_dates = '{"ita.1": "2027-01-08T17:00:00Z"}',
    kickoffs_checked_at = NULL
WHERE id = '6371d198-55ac-4ad1-add5-fc0ee5e00e00'
  AND week = 16
  AND league_start_dates <> '{"ita.1": "2027-01-08T17:00:00Z"}';

COMMIT;

-- Check: one row, week 16, Serie A from Friday 18:00.
SELECT week, start_date, league_start_dates FROM gameweeks WHERE league_start_dates <> '{}';
