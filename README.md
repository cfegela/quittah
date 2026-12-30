# Quittah

A gamified harm reduction app. Players start each week with 500 points, log their day, and compete on real-time league leaderboards.

## Rules

| Activity | Points | Daily limit |
|---|---|---|
| Weekly starting balance | +500 | resets Monday 00:00 (player's timezone) |
| Alcoholic drink | −50 each | none |
| Restaurant meal | −50 each | none |
| Social & network media, per 30 min | −25 each | none |
| Red wine, first glass of the day | +50 | — |
| Red wine, each glass after | −50 each | none |
| THC, first use of the day | +50 | — |
| THC, each use after | −50 each | none |
| Eat a salad | +50 | 1 |
| Exercise, per 30 min | +25 | 4 (2 hours) |
| Hobbies, per 30 min | +25 | 4 (2 hours) |
| Read a book, per 30 min | +25 | 4 (2 hours) |
| Sexual activity | +50 | 1 |
| Sleep 8 hours | +50 | 1 |
| Take medications | +50 | 1 |

- Weeks run Monday 00:00:00 to Sunday 23:59:59 in each player's own timezone.
- Players can log today or yesterday: each day stays editable until midnight at the end of the next day, then locks. There is no penalty for a day left blank; reminder emails nudge players instead.
- Scores can go negative. Everything is on the honor system.
- A player has one weekly score that counts in every league they're in. Someone joining mid-week starts with the full 500, and days before they joined are never penalized.
- Leaderboards show totals only (this week and last week), never individual activities.

The rules live in `shared/rules.ts` and `shared/week.ts`. The worker and the UI both use them, and `test/scoring.test.ts` covers them.

## Stack

- **Cloudflare Workers** with [Hono](https://hono.dev) for the API (`worker/`), plus static assets for the React SPA (`src/`).
- **D1** for users, sessions, entries, check-ins and leagues (`migrations/`). Scores are computed from the entry log on read, so rule changes apply consistently and no stored totals can drift.
- **Durable Objects**: one `LeagueRoom` per league holds the leaderboard WebSockets (hibernatable) and tells clients to refetch whenever a member logs something. Clients also refetch every 5 minutes and when the tab regains focus, as a safety net.
- **Google sign-in** via OAuth 2.0 / OpenID Connect, with HttpOnly session cookies (SHA-256-hashed tokens in D1).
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

- The player who creates a league is its **commissioner**. They can promote members to **co-commissioner**. Co-commissioners can change scoring and add or remove other co-commissioners, but can't demote the commissioner. If the commissioner leaves or deletes their account, a co-commissioner takes over, or else the longest-standing member.
- Commissioners choose which activities count in their league on the league page. Leaderboards score each player under that league's rules. The Home page's "This week" score always counts every activity, and the league list shows your score in each league.
- Rule changes are stored in `league_rule_changes` (what's turned **off**, so new activities count by default). This week always uses the current rules. Last week's result uses the rules in effect when that week ended in the player's timezone (`shared/leagueRules.ts`).

## Reminder emails

A cron trigger runs every 15 minutes (`worker/reminders.ts`). In each player's own timezone it sends:

- **8:30pm:** "Log your day", if today isn't logged yet.
- **9:00am:** "Yesterday isn't logged yet", if yesterday still isn't logged (it locks at midnight that night).

Only players with reminders on (the default) who have logged in the last 14 days, or signed up in that time, get them. `reminder_log` makes each reminder go out at most once. Mail is sent from `reminders@quittah.com` through Cloudflare Email Service (the `EMAIL` binding; quittah.com is onboarded as a sending domain). Every email carries RFC 8058 one-click `List-Unsubscribe` headers and a link to `/email/unsubscribe`. Players can also toggle reminders in Settings.

To test locally, trigger the cron with `curl -X POST -H 'Content-Type: application/json' -d '{"cron":"*/15 * * * *"}' "http://localhost:5173/cdn-cgi/local/explorer/api/local/scheduled?worker=quittah"`. Simulated emails are written under `.cloudflare/tmp/email/`.

## Domains

Production is served at **https://quittah.com**. `www.quittah.com` and `quittah.cfegela.workers.dev` answer too, but the Worker 301-redirects them to `https://quittah.com`, the only origin registered with Google sign-in. The hostname is set with `CANONICAL_HOST` and `domains` in `cloudflare.config.ts`.

## Layout

```
cloudflare.config.ts  Worker, bindings, Durable Object exports
migrations/           D1 schema
shared/               Scoring rules and date math (used by worker + UI)
worker/               API (index.ts), Google auth (auth.ts), LeagueRoom Durable Object
src/                  React SPA: Home (logging), League (live leaderboard), Join, Settings, Legal (/privacy, /terms)
public/               Logo and icons (source art in design/)
```
