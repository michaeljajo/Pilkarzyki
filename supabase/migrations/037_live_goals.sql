-- Live goals.
--
--   results.is_automatic      written by the app from the match feeds. False for
--                             everything an admin entered, which the app never
--                             changes. Existing rows are the admin's.
--   gameweeks.goals_check_at  when goals are next worth looking up.
--
-- The schedule runs every minute but only calls the app while a gameweek is in
-- progress and due, so nothing happens between rounds.
--
-- Apply BEFORE deploying the code that uses these columns. Safe to re-run.
--
-- To stop live goals:    SELECT cron.unschedule('live-goals');
-- To see recent calls:   SELECT * FROM net._http_response ORDER BY created DESC LIMIT 10;

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

ALTER TABLE results
  ADD COLUMN IF NOT EXISTS is_automatic BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE gameweeks
  ADD COLUMN IF NOT EXISTS goals_check_at TIMESTAMPTZ;

COMMENT ON COLUMN results.is_automatic IS 'Written from the match feeds; false once an admin enters or changes it.';
COMMENT ON COLUMN gameweeks.goals_check_at IS 'Next time live goals are looked up; null means as soon as the gameweek starts.';

-- Scheduling under an existing name replaces that job.
SELECT cron.schedule(
  'live-goals',
  '* * * * *',
  $job$
    SELECT net.http_post(
      url := 'https://fantasy-football-zeta-one.vercel.app/api/cron/live-goals',
      timeout_milliseconds := 30000
    )
    WHERE EXISTS (
      SELECT 1
      FROM public.gameweeks g
      JOIN public.leagues l ON l.id = g.league_id
      WHERE l.is_active
        AND NOT g.is_completed
        AND now() BETWEEN g.start_date AND g.end_date + INTERVAL '3 hours'
        AND (g.goals_check_at IS NULL OR g.goals_check_at <= now())
    );
  $job$
);

-- The scheduler logs every run; keep one week.
SELECT cron.schedule(
  'live-goals-log-cleanup',
  '0 3 * * 0',
  $job$ DELETE FROM cron.job_run_details WHERE end_time < now() - INTERVAL '7 days'; $job$
);
