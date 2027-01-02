# Quittah

A gamified harm reduction app. Players get 500 points every Monday, log their day in a league, and compete on real-time league leaderboards.

## Rules

| Activity | Points | Daily limit |
|---|---|---|
| Weekly bonus | +500 | added every Monday 00:00 (player's timezone) |
| Alcoholic Drinks | −50 each | none |
| Restaurant Meals | −50 each | none |
| Social & Network Media, per 30 min | −25 each | none |
| Red Wine, first glass of the day | +50 | — |
| Red Wine, each glass after | −50 each | none |
| THC, first use of the day | +50 | — |
| THC, each use after | −50 each | none |
| Chores & Adulting, per 30 min | +25 | 2 (1 hour) |
| Eat Salad | +50 each | none |
| Physical Exercise, per 30 min | +25 | 4 (2 hours) |
| Hobbies, per 30 min | +25 | 4 (2 hours) |
| Read Books, per 30 min | +25 | 4 (2 hours) |
| Sexual Activity | +50 each | 2 |
| Full Night's Sleep (8 hours) | +50 | 1 |
| Healthcare & Wellbeing, per 30 min | +25 | 2 (1 hour); days before Dec 31, 2026 keep +50 once a day |

- Weeks run Monday 00:00:00 to Sunday 23:59:59 in each player's own timezone.
- Players can log today or yesterday: each day stays editable until midnight at the end of the next day, then locks. There is no penalty for a day left blank; reminder emails nudge players instead.
- Scores can go negative. Everything is on the honor system.
- Within a season, a league score is a running total: a player who ends Sunday at 800 starts Monday at 1,300. It starts over when a new season begins. Someone joining mid-week gets the full 500 for that week, and days before they joined are never penalized.
- One log counts in every league you're in that counts that activity (a league's custom activities only in that league). Each league scores you from the day you joined it, so a league you create or join starts you at 500 for that week. Home lists every activity from all your leagues in one place; its score panel shows one league at a time: **Current** in Your Leagues marks it, and **Select** switches it. The day's points beside Today / Yesterday follow the selected league.
- Each league scores with its own activities. Each week uses the rules in effect when it ended, so changing a league's scoring only affects the current week and later.
- Leaderboards show scores only, never individual activities.

The rules live in `shared/rules.ts` and `shared/week.ts`. The worker and the UI both use them, and `test/scoring.test.ts` covers them.

## Stack

- **Cloudflare Workers** with [Hono](https://hono.dev) for the API (`worker/`), plus static assets for the React SPA (`src/`).
- **D1** for users, sessions, entries, check-ins and leagues (`migrations/`). Scores are computed from the entry log on read, so rule changes apply consistently and no stored totals can drift.
- **Durable Objects**: one `LeagueRoom` per league holds the leaderboard WebSockets (hibernatable) and tells clients to refetch whenever a member logs something. Clients also refetch every 5 minutes and when the tab regains focus, as a safety net.
- **Google sign-in** via OAuth 2.0 / OpenID Connect, with HttpOnly session cookies (SHA-256-hashed tokens in D1). Players are signed out every night at 2am in their own timezone (an open app checks in just after and shows the sign-in page). The app page is revalidated on every load and its scripts are content-hashed, so each visit loads the latest version (sign-in doesn't send `Clear-Site-Data`, which can stall the browser for a long time while it clears its cache).
- Built and deployed with the [`cf` CLI](https://developers.cloudflare.com/cf/) and the Cloudflare Vite plugin. Configuration is in `cloudflare.config.ts`.

## Local development

```sh
npm install
cp .dev.vars.example .dev.vars   # add Google credentials (optional for local use, see below)
npm run db:migrate:local
npm run dev                      # http://localhost:5173
```

You don't need Google credentials locally. In development mode, `http://localhost:5173/auth/dev?name=Alice` signs you in as a test player. Use a second browser profile, for example `?name=Bob`, to try leagues and invites. That route only works in development mode on localhost, and returns 404 in production.

```sh
npm test          # scoring rules
npm run typecheck
```

## Deploying to Cloudflare

1. **Sign in:** `npx cf auth login`
2. **Database:** already created (`D1_DATABASE_ID` in `cloudflare.config.ts`). For a fresh account, run `npx cf d1 create --name quittah` and update that id and the `db:migrate:*` scripts.
3. **Apply the schema:** `npm run db:migrate:remote`
4. **Create a Google OAuth client** (Google Cloud Console → APIs & Services → Credentials → OAuth client ID → Web application). Add these authorized redirect URIs:
   - `https://quittah.com/auth/callback`
   - `http://localhost:5173/auth/callback` (only if you want real Google sign-in locally)
5. **Deploy with secrets:** create `prod.secrets.env` (git-ignored) containing
   ```
   GOOGLE_CLIENT_ID=...
   GOOGLE_CLIENT_SECRET=...
   ```
   then run `npx cf deploy --secrets-file prod.secrets.env`. Later deploys can just run `npm run deploy`. To change a secret on the live Worker: `npx cf workers secrets update GOOGLE_CLIENT_SECRET --worker quittah --type secret_text`.

To add a schema change later, run `npx cf d1 migrations create`, then apply it with the migrate scripts.

## League rules and commissioners

- Every new player starts in a league named **Default** that they're the commissioner of, so they can choose its activities right away (and invite people to it).
- Commissioners and co-commissioners can rename a league from the league page ("Edit name").
- The commissioner can delete a league for everyone ("Delete League", after a confirmation). Its members, rules, custom activities, past seasons, and entries logged for its custom activities go with it; players' other logs stay.
- The player who creates a league is its **commissioner**. They can promote members to **co-commissioner**. Co-commissioners can change scoring, but only the commissioner can add or remove co-commissioners. If the commissioner leaves or deletes their account, a co-commissioner takes over, or else the longest-standing member.
- Commissioners choose which activities count in their league on the league page. Leaderboards score each player under that league's rules. Home offers the built-in activities at least one of your leagues counts (every activity if you're in no league yet), plus each league's live custom activities under its name.
- Rule changes are stored in `league_rule_changes` (what's turned **off**, so new activities count by default). The current week always uses the current rules. Each past week uses the rules in effect when that week ended in the player's timezone (`shared/leagueRules.ts`).

## Custom activities

- Commissioners and co-commissioners can add up to 20 custom activities to a league from the Scoring card ("+ Add Custom League Activity"). Each has a name, a type (Cut back, In moderation, or Do more), points (25, 50, or 100), increments (each time or per 30 min), and a limit (none; 1x/day or 2x/day for each-time activities; 1, 2 or 3 hrs/day for per-30-min ones). "In moderation" can't be 1x/day.
- Custom activities show a flag in their type's color: red for Cut back, yellow for In moderation, green for Do more.
- Players log a league's custom activities on Home, under the league's name. They count only in that league.
- Each custom activity has a checkbox on the Scoring card, like the built-in ones. Turning one off works the same way: it stops counting from this week on, past weeks keep the rules they had, and it's stored with the other rule changes as `custom:<id>` in `league_rule_changes.disabled`. Home hides a custom activity that's turned off.
- The pencil beside a custom activity's name opens its editor, which also has Delete. Deleting a custom activity removes it from Home and stops new logs. Entries already logged keep counting, so past standings don't change. Custom activities live in `league_activities`; their entries use the type `custom:<id>` (`shared/custom.ts`).

## Personal activities

- Players can add up to 20 personal activities of their own on Home ("+ Add Personal Activity" in the Personal section, after the league sections): a name (up to 40 characters) and a green flag (something to do more) or a red flag (something to avoid). Each row's Edit opens the same modal, with Delete.
- They aren't scored: no league sees them, the day's points ignore them, and logging one doesn't count as logging the day. Any number a day, on the days you can log anything else (today, and yesterday until midnight tonight). Only the player sees them.
- The weekly summary mentions them once (on the first league's section): the model gets only counts by flag color, this week and the week before, and the email lists them by name under **Personal Flags**.
- Storage: `personal_activities` and `personal_entries` (apart from `entries`, so scoring never sees them; deleting an activity deletes its logs) (`shared/personal.ts`).

## Message boards

- Each league has a message board (menu → **Messages**): a flat, text-only feed like a messaging app (oldest at the top, newest at the bottom, the compose box docked to the bottom of the screen), up to 500 characters a post, visible only to the league's members. With more than one league, chips at the top switch boards.
- Authors edit or delete their own posts from the pencil icon (a modal with Save and Delete); commissioners and co-commissioners can delete anyone else's post in their league with the trash icon. Posts are deleted with the author's account or the league.
- New posts, edits, and deletions arrive live over the league's WebSocket. Unread posts (others' posts since you last opened that board, or since you joined) show as a dot on the menu button and a count beside Messages; the app checks every minute while open. Posting counts toward the create limit (10 a minute).
- Storage: `league_messages`, and `message_reads` (when each player last read each board).

## Seasons

- A league is always in a numbered season. Season 1 counts everything since the league began.
- The commissioner can give the current season an end date (always a Sunday, at most 3 calendar months after the season's start; for Season 1, 3 months from today), move it, or clear it. Adding an end date leaves scores as they are.
- A season ends at midnight on its end date in each player's timezone. The next season starts on Monday with no end date, and every league score starts over: 500 for that week, plus that week's points.
- Each league's board counts its current season only: 500 for each week of the season a player took part in (a full 500 even for a partial first or last week), plus their activity points from season days. Home's score panel shows your score in the selected league.
- Finished seasons are listed under **Past Seasons** on the league page, with their champion and final standings. For the first week of a new season, the board also shows the last season's champion.
- The cron records the rollover once it's Monday everywhere (noon UTC Monday), and saves each finished season's final standings once its last Sunday can't be logged anywhere (noon UTC Tuesday); until then they're worked out live. Deleting an account removes the player from saved standings.
- Storage: `leagues.season_number`, `season_start` (NULL for Season 1) and `season_end`; finished seasons in `league_seasons` (`standings` is JSON). Past weeks of a season use the rules in effect when the week or the season ended, whichever came first.

## Reminder emails

A cron trigger runs every 15 minutes (`worker/reminders.ts`). In each player's own timezone it sends:

- **8:30pm:** "Log your day", if today isn't logged yet.
- **9:00am:** "Yesterday isn't logged yet", if yesterday still isn't logged (it locks at midnight that night).

Only players with reminders on (the default) who have logged in the last 14 days, or signed up in that time, get them. `reminder_log` makes each reminder go out at most once. Mail is sent from `reminders@quittah.com` through Cloudflare Email Service (the `EMAIL` binding; quittah.com is onboarded as a sending domain). Every email carries RFC 8058 one-click `List-Unsubscribe` headers and a link to `/email/unsubscribe`. Players can also toggle reminders in Settings.

To test locally, trigger the cron with `curl -X POST -H 'Content-Type: application/json' -d '{"cron":"*/15 * * * *"}' "http://localhost:5173/cdn-cgi/local/explorer/api/local/scheduled?worker=quittah"`. Simulated emails are written under `.cloudflare/tmp/email/`.

## Weekly summary emails

On Monday between 10am and 12:30pm in each player's timezone, the same cron sends last week's summary (`worker/summary.ts`): one email with a section per league, each with its own short AI-written recap of the week scored under that league's rules, the week's activity points, the week before, days logged, and the player's season score and rank.

- Written by Workers AI (`@cf/openai/gpt-oss-120b`, the `AI` binding). The model sees only activity counts and points (and counts of personal green and red flags): never names, email addresses, league names, or custom or personal activity names. If the AI call fails, the email carries a plain recap built from the numbers instead.
- Goes to every player with weekly summaries on (the default) who had signed up by the end of that week, including weeks with nothing logged. `reminder_log` (kind `weekly`, date = the week's Monday) makes it go out once.
- Has its own unsubscribe link (`/email/unsubscribe-summary`), separate from daily reminders. Players can toggle it in Settings.
- Settings also has "Send me last week's summary now", which emails the signed-in player their summary right away (at most once every 2 minutes), for previewing it.
- The AI binding always runs remotely, also in local development (it uses your Cloudflare account). Unit tests leave it out.

## Security

- Every response carries `X-Frame-Options: DENY`, `nosniff`, a `Referrer-Policy` and a `Permissions-Policy`; production adds a Content-Security-Policy (only the site's own scripts, fonts and images; `frame-ancestors 'none'`) and HSTS. Cloudflare Web Analytics is off for the zone, which the CSP would block anyway.
- Rate limits (Workers rate-limit bindings): sign-in 20 a minute per IP; API writes 120 a minute per player; creating leagues, custom or personal activities, or posts, and joining leagues, 10 a minute per player. Weekly summary previews: 3 a day.
- A player can change their timezone once a week (after the first time), so a switch can't reopen closed days.
- The cron deletes expired sessions and any past their 2am sign-out.

## Domains

Production is served at **https://quittah.com**. `www.quittah.com` and `quittah.cfegela.workers.dev` answer too, but the Worker 301-redirects them to `https://quittah.com`, the only origin registered with Google sign-in. The hostname is set with `CANONICAL_HOST` and `domains` in `cloudflare.config.ts`.

## Layout

```
cloudflare.config.ts  Worker, bindings, Durable Object exports
migrations/           D1 schema
shared/               Scoring rules and date math (used by worker + UI)
worker/               API (index.ts), Google auth (auth.ts), LeagueRoom Durable Object
src/                  React SPA: Home (logging), League (live leaderboard), Join, Settings, Legal (/privacy, /terms)
public/               Phoenix logo and icons (source art: quittah-phoenix.png)
```
