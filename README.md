# Dark Matter Sports

NHL scores, live game centre, standings, push alerts and a friends' playoff pool.
Live at https://sports.darkmatterlabs.ca · Netlify project `darkmatter-sports`.

- `public/`: the app (plain HTML/CSS/JS, installable as a Home Screen web app)
- `netlify/functions/nhl.mts`: cached read-only proxy to the public NHL feed
- `netlify/functions/push.mts`: saves each device's push subscription + teams (no accounts)
- `netlify/functions/alerts.mts`: runs every minute; goals, puck drop, close-and-late, finals, pool series results
- `netlify/functions/profile.mts`: carries setup from Safari into the iPhone Home Screen app (restore code + dynamic manifest)
- `netlify/functions/pool.mts`: playoff pool (random order, pick 1 also gets the last pick, etc.)

Env vars (Netlify): `GROUP_CODE`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`.
