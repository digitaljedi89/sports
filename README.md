# Dark Matter Sports

NHL scores, live game centre, standings, push alerts and a friends' playoff pool.
Live at https://sports.darkmatterlabs.ca · Netlify project `darkmatter-sports`.

- `public/`: the app (plain HTML/CSS/JS, installable as a Home Screen web app)
- `netlify/functions/nhl.mts`: cached read-only proxy to the public NHL feed
- `netlify/functions/push.mts`: saves each device's push subscription + teams (no accounts)
- `netlify/functions/alerts.mts`: runs every minute; goals, puck drop, close-and-late, finals, pool series results
- `netlify/functions/news-refresh.mts` (every 5 min) + `netlify/lib/news.mts`: merges ESPN, NHL.com, Daily Faceoff, Sportsnet, Free Press, ESPN transactions/injuries into Blobs; pushes trade/signing alerts. `news.mts` serves it at `/api/news` (includes per-source status).
- `netlify/functions/me.mts`: who's signed in; entering the admin key once makes that account an admin
- `netlify/functions/records.mts`: past pool champions (admin-entered); everything else in Records is computed from the pools
- Accounts: Supabase email + password (`public/vendor/supabase-*.js`). Nickname, teams and alert choices live in `sports_profiles`; pool seats belong to the account. Run `supabase-accounts.sql` once.
- `netlify/functions/pool.mts`: playoff pool (random order, pick 1 also gets the last pick, etc.)

Env vars (Netlify): `POOL_ADMIN_KEY`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`. (`GROUP_CODE` is no longer used; sign-in replaced it.)
