-- =====================================================================
-- Migration 043: Lineup reminder at 16:00 on the day a gameweek starts
--
-- The reminder no longer follows each manager's own deadline. It goes out at
-- 16:00 Warsaw time on the gameweek's first day (normally Friday) to everyone
-- who has not saved a lineup. The scheduler calls the app every minute from
-- 16:00 until the gameweek starts, so a failed call is repeated; each manager
-- is still reminded once.
--
-- Apply AFTER deploying the code that sends at 16:00. With the old code this
-- schedule would leave out everyone whose deadline is later than 19:00.
--
-- To stop reminders:  SELECT cron.unschedule('lineup-reminders');
-- =====================================================================

-- Scheduling under an existing name replaces that job.
SELECT cron.schedule(
  'lineup-reminders',
  '* * * * *',
  $job$
    SELECT net.http_post(
      url := 'https://pilkarzyki-michaels-projects-3c70005d.vercel.app/api/cron/lineup-reminders',
      timeout_milliseconds := 30000
    )
    WHERE EXISTS (
      SELECT 1
      FROM public.gameweeks g
      JOIN public.leagues l ON l.id = g.league_id
      WHERE l.is_active
        AND NOT g.is_completed
        AND now() BETWEEN
          ((g.start_date AT TIME ZONE 'Europe/Warsaw')::date + TIME '16:00') AT TIME ZONE 'Europe/Warsaw'
          AND g.start_date
    );
  $job$
);

-- Check: the job and its new condition.
SELECT jobname, schedule, active, command FROM cron.job WHERE jobname = 'lineup-reminders';
