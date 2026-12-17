-- =====================================================================
-- Migration 041: "Gol cofnięty" notifications
--
--   goal_notification_state  now remembers which goals still stand, by number,
--                            instead of only how many there are. Numbers come
--                            from a counter that never goes down, so a goal
--                            scored after another was taken away is a new one.
--   notification_log         accepts the new kind, goal_removed
--
-- Apply BEFORE deploying the code that uses it. Safe to re-run. The code
-- running until then keeps working: it only knows the old columns, and the new
-- code catches up with whatever it announced in the meantime.
-- =====================================================================

BEGIN;

ALTER TABLE notification_log DROP CONSTRAINT IF EXISTS notification_log_kind_check;
ALTER TABLE notification_log ADD CONSTRAINT notification_log_kind_check
  CHECK (kind IN ('lineup_reminder', 'goal', 'goal_removed', 'results'));

ALTER TABLE goal_notification_state
  ADD COLUMN IF NOT EXISTS goals_counter        INTEGER   NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS goals_standing       INTEGER[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS goals_dropped_to     INTEGER,
  ADD COLUMN IF NOT EXISTS goals_dropped_at     TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS own_goals_counter    INTEGER   NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS own_goals_standing   INTEGER[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS own_goals_dropped_to INTEGER,
  ADD COLUMN IF NOT EXISTS own_goals_dropped_at TIMESTAMPTZ;

COMMENT ON TABLE goal_notification_state IS 'Goals per player already announced in a gameweek. Server only.';
COMMENT ON COLUMN goal_notification_state.goals_counter IS 'Last number given to a goal. Never goes down.';
COMMENT ON COLUMN goal_notification_state.goals_standing IS 'Numbers of the announced goals that still stand, lowest first.';
COMMENT ON COLUMN goal_notification_state.goals_dropped_to IS 'Set while fewer goals are reported than stand: how many.';
COMMENT ON COLUMN goal_notification_state.goals_dropped_at IS 'Since when no more than goals_dropped_to have been reported.';
COMMENT ON COLUMN goal_notification_state.goals_notified IS 'Not used since 041.';
COMMENT ON COLUMN goal_notification_state.own_goals_notified IS 'Not used since 041.';

-- Goals announced so far carry the numbers 1 to N. The counter also covers
-- numbers used by goals that were taken away again. Rows that already have a
-- counter are left alone, which is what makes a second run harmless.
UPDATE goal_notification_state AS state
SET goals_standing = ARRAY(SELECT generate_series(1, state.goals_notified)),
    goals_counter = GREATEST(state.goals_notified, (
      SELECT COALESCE(MAX(split_part(log.ref_key, ':', 4)::INTEGER), 0)
      FROM notification_log AS log
      WHERE log.kind = 'goal'
        AND log.ref_key LIKE concat(state.gameweek_id, ':', state.player_id, ':%')
        AND split_part(log.ref_key, ':', 4) ~ '^[0-9]+$'
    ))
WHERE state.goals_counter = 0;

UPDATE goal_notification_state AS state
SET own_goals_standing = ARRAY(SELECT generate_series(1, state.own_goals_notified)),
    own_goals_counter = GREATEST(state.own_goals_notified, (
      SELECT COALESCE(MAX(substr(split_part(log.ref_key, ':', 4), 3)::INTEGER), 0)
      FROM notification_log AS log
      WHERE log.kind = 'goal'
        AND log.ref_key LIKE concat(state.gameweek_id, ':', state.player_id, ':%')
        AND split_part(log.ref_key, ':', 4) ~ '^og[0-9]+$'
    ))
WHERE state.own_goals_counter = 0;

COMMIT;
