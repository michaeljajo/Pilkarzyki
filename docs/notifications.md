# Push notifications

The app is a PWA: `src/app/manifest.ts` makes it installable and `public/sw.js`
shows notifications. The service worker caches nothing.

iPhones read the app's name, icon and status bar style only when it is added to
the home screen, so a change to any of them needs the app removed and added
again. That also turns notifications off until they are enabled in the new copy.

| Notification | Sent | Code |
|---|---|---|
| Lineup reminder | at 16:00 Warsaw time on the gameweek's first day (normally Friday), to managers who have not saved a lineup | `src/lib/lineup-reminders.ts` |
| Goal | after results are written and scores recalculated | `src/lib/match-notifications.ts` |
| Goal taken away | when an announced goal disappears, to whoever was told of it | `src/lib/match-notifications.ts` |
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
- **Every goal has its own number**, from a counter per player and gameweek that
  never goes down, so a goal scored after one was taken away is announced too.
  `goal_notification_state` keeps the counter and the numbers still standing.
  Results only say how many goals a player has, so the latest one is taken away.
- **The feeds sometimes lose a goal for a moment.** A drop in automatic results
  counts once it has lasted 3 minutes. It is confirmed by a later run of
  `live-goals`: every minute during matches, otherwise within about 16 minutes.
  What an admin enters counts at once.

## Setup

Keys: `npx web-push generate-vapid-keys`, stored as `NEXT_PUBLIC_VAPID_PUBLIC_KEY`
and `VAPID_PRIVATE_KEY` in the Vercel project `pilkarzyki`, the one managers use.
The public key is built into the pages, so a change needs a new deployment. New
keys also silence every device until its owner turns notifications on again.

The schedules are in `supabase/migrations/040_push_notifications.sql`, with the
commands that stop them. `041_goal_removal_notifications.sql` adds the numbering
of goals.
