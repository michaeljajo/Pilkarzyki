# Push notifications

The app is a PWA: `src/app/manifest.ts` makes it installable and `public/sw.js`
shows notifications. The service worker caches nothing.

iPhones read the app's name, icon and status bar style only when it is added to
the home screen, so a change to any of them needs the app removed and added
again. That also turns notifications off until they are enabled in the new copy.

| Notification | Sent | Code |
|---|---|---|
| Lineup reminder | in the last hour before a manager's own deadline, if a lineup is missing | `src/lib/lineup-reminders.ts` |
| Goal | after results are written and scores recalculated | `src/lib/match-notifications.ts` |
| Result | once the last player of both lineups has played, per league or cup match | `src/lib/match-notifications.ts` |

- Who is told what is decided by pure functions in
  `src/lib/match-notification-plan.ts`, which the unit tests cover.
- **Nothing is sent twice.** `sendPushToUser` claims a row in `notification_log`
  before sending and gives it back if no device accepted the message.
- **Nothing can break results.** Writers call `notifyAfterResponse`, which runs
  after the response is sent and never throws. Call it from any new code that
  writes `results` or closes a gameweek.
- A match that only becomes final when the nightly job closes the gameweek is
  announced at 8:00 by `/api/cron/results-notifications`.
- A goal that is taken back and scored again is not announced again: goals are
  numbered, and that number was already used.

## Setup

Keys: `npx web-push generate-vapid-keys`, stored as `NEXT_PUBLIC_VAPID_PUBLIC_KEY`
and `VAPID_PRIVATE_KEY` in the Vercel project `pilkarzyki`, the one managers use.
The public key is built into the pages, so a change needs a new deployment. New
keys also silence every device until its owner turns notifications on again.

The schedules are in `supabase/migrations/040_push_notifications.sql`, with the
commands that stop them.
