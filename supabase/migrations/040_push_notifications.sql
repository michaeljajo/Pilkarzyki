-- =====================================================================
-- Migration 040: Push notifications
--
--   push_subscriptions       one row per phone or browser that wants them
--   notification_log         what was sent, so nothing is sent twice
--   goal_notification_state  the goals already announced, per player
--
-- Schedules (all times inside the conditions are absolute instants):
--   lineup-reminders       every minute, from shortly before a gameweek starts
--                          until it locks. No deadline is earlier than
--                          start_date, because only matches from then on count.
--   results-notifications  8:00 Warsaw, for matches that only became final when
--                          the nightly job closed the gameweek.
--   live-goals             now calls the address the managers use. Only that
--                          deployment has the push keys, and goals are announced
--                          by whichever deployment looks them up.
--
-- Apply BEFORE deploying the code that uses it. Safe to re-run.
--
-- To stop reminders:  SELECT cron.unschedule('lineup-reminders');
-- To stop results:    SELECT cron.unschedule('results-notifications');
-- =====================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint        TEXT NOT NULL UNIQUE,
  p256dh          TEXT NOT NULL,
  auth            TEXT NOT NULL,
  user_agent      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_success_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS push_subscriptions_user_id_idx ON push_subscriptions (user_id);

CREATE TABLE IF NOT EXISTS notification_log (
  id       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind     TEXT NOT NULL CHECK (kind IN ('lineup_reminder', 'goal', 'results')),
  ref_key  TEXT NOT NULL,
  sent_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, kind, ref_key)
);

CREATE TABLE IF NOT EXISTS goal_notification_state (
  gameweek_id        UUID NOT NULL REFERENCES gameweeks(id) ON DELETE CASCADE,
  player_id          UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  goals_notified     INTEGER NOT NULL DEFAULT 0,
  own_goals_notified INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (gameweek_id, player_id)
);

COMMENT ON TABLE push_subscriptions IS 'Devices that receive push notifications. Server only.';
COMMENT ON TABLE notification_log IS 'Notifications sent; the unique key is what prevents duplicates. Server only.';
COMMENT ON TABLE goal_notification_state IS 'Goals per player already announced in a gameweek. Server only.';

-- Goals entered before notifications existed are not news.
INSERT INTO goal_notification_state (gameweek_id, player_id, goals_notified, own_goals_notified)
SELECT gameweek_id, player_id, goals, own_goals
FROM results
WHERE goals > 0 OR own_goals > 0
ON CONFLICT DO NOTHING;

-- No policies on purpose: only the server may use these (see 038).
ALTER TABLE push_subscriptions      ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_log        ENABLE ROW LEVEL SECURITY;
ALTER TABLE goal_notification_state ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON push_subscriptions, notification_log, goal_notification_state
FROM anon, authenticated;

COMMIT;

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
        AND now() BETWEEN g.start_date - INTERVAL '61 minutes' AND g.lock_date
    );
  $job$
);

-- 8:00 in Warsaw is 6:00 or 7:00 UTC, depending on the season.
SELECT cron.schedule(
  'results-notifications',
  '0 6,7 * * *',
  $job$
    SELECT net.http_post(
      url := 'https://pilkarzyki-michaels-projects-3c70005d.vercel.app/api/cron/results-notifications',
      timeout_milliseconds := 30000
    )
    WHERE extract(hour FROM now() AT TIME ZONE 'Europe/Warsaw') = 8
      AND EXISTS (
        SELECT 1
        FROM public.gameweeks g
        JOIN public.leagues l ON l.id = g.league_id
        WHERE l.is_active
          AND g.is_completed
          AND g.end_date BETWEEN now() - INTERVAL '12 hours' AND now()
      );
  $job$
);

-- Same job as in 037, at the address the managers use.
SELECT cron.schedule(
  'live-goals',
  '* * * * *',
  $job$
    SELECT net.http_post(
      url := 'https://pilkarzyki-michaels-projects-3c70005d.vercel.app/api/cron/live-goals',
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
