-- Close public access to tables only the server uses.
--
-- The anon key is in every visitor's browser, so whatever the anon and
-- authenticated roles may do, anyone may do. The server uses the service role,
-- which bypasses RLS and keeps its own grants, so the app is unaffected.
--
--   1. Seven tables never had RLS: anyone could read, change and delete rows.
--   2. Two debugging views ran with their owner's rights, bypassing RLS.
--   3. users was readable by anyone, names and e-mail addresses included.
--
-- Draft pages listen to drafts, draft_picks, draft_drops, draft_delegations and
-- draft_messages with the anon key. Those tables are deliberately not touched.
--
-- Safe to re-run.

BEGIN;

-- 1. Tables. No policies on purpose: only the server may use them.
ALTER TABLE default_lineups        ENABLE ROW LEVEL SECURITY;
ALTER TABLE default_cup_lineups    ENABLE ROW LEVEL SECURITY;
ALTER TABLE manual_tiebreakers     ENABLE ROW LEVEL SECURITY;
ALTER TABLE cup_manual_tiebreakers ENABLE ROW LEVEL SECURITY;
ALTER TABLE player_transfers       ENABLE ROW LEVEL SECURITY;
ALTER TABLE cup_et_lineups         ENABLE ROW LEVEL SECURITY;
ALTER TABLE cup_penalty_lineups    ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON
  default_lineups,
  default_cup_lineups,
  manual_tiebreakers,
  cup_manual_tiebreakers,
  player_transfers,
  cup_et_lineups,
  cup_penalty_lineups
FROM anon, authenticated;

-- 2. Views.
ALTER VIEW player_transfers_with_league SET (security_invoker = true);
ALTER VIEW cross_league_data_issues     SET (security_invoker = true);

REVOKE ALL ON player_transfers_with_league, cross_league_data_issues
FROM anon, authenticated;

-- 3. Users. RLS policies on other tables (drafts among them) look up the
--    caller by these three columns, so they have to stay readable.
REVOKE ALL ON users FROM anon, authenticated;
GRANT SELECT (id, clerk_id, is_admin) ON users TO anon, authenticated;

COMMIT;
