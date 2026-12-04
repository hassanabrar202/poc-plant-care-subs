# In-app subscriptions that survive retries and late events: a working concept

[![ci](https://github.com/hassanabrar202/poc-plant-care-subs/actions/workflows/ci.yml/badge.svg)](https://github.com/hassanabrar202/poc-plant-care-subs/actions/workflows/ci.yml)

Live: https://plant-care-subs.hassanabrar.com (online until 18 Dec 2026). The subscription screen opens directly at https://plant-care-subs.hassanabrar.com/?tab=sub

## The problem, in the team's words

A small team building a plant care app asked for a developer with:

> "Strong TypeScript/JavaScript, front end and back end"

and, as a bonus, someone who has

> "shipped a mobile app (React Native/Expo especially), built in-app subscriptions, or set up automated testing."

The paywall screen is the easy part of in-app subscriptions. The part that goes wrong in production is the server side: the store tells your backend what happened through webhooks, it sends some of them twice, and it does not promise to send them in order. An app that trusts each event as it lands will, sooner or later, lock out someone who paid or keep serving someone who got a refund.

## What this proves

1. **One Expo + TypeScript app** (React Native, also exported for the web) with a plant list, locked Plus content and a paywall.
2. **The server decides what is unlocked.** The API does not send the locked plants' care jobs to a free user at all. There is no `isPremium` flag in the app to flip.
3. **A webhook receiver that is safe against the two classic faults:**
   - a retried event (same event id) is stored once and applied once, and still answered with 200 so the store stops retrying;
   - an older event that arrives late is logged but cannot overwrite a newer state.
4. **Signature first.** The receiver checks an HMAC of the raw body before it parses anything. An unsigned request gets 401 and nothing is stored.
5. **21 automated tests, run in CI on every push.** The subscription rules are one pure function, so trial, renewal, cancel, card failure and grace period, expiry, refund, duplicates and late events are each a test that runs in a few milliseconds.

## Try it (2 minutes)

1. Open the live link. You are on the free plan: 3 plants, 5 locked.
2. Tap a locked plant, pick a plan, **Start 7-day free trial**. All 8 plants unlock.
3. On the **Subscription** tab press **Payment taken (renew)**, then **Send the last event again**: the log shows "duplicate, ignored" and the plan does not change.
4. Press **Deliver an old event late**: an "expired" event from before the renewal arrives. It is logged as "late, ignored" and you keep access.
5. Press **Card fails**: access stays for a grace period. Press **Refund**: access ends at once and the plants lock again.

## How it is built

```
app/   Expo (React Native + TypeScript). App.tsx is the whole UI, src/api.ts the typed API client.
api/   Cloudflare Worker (Hono + TypeScript) with a D1 database.
  src/entitlement.ts   the subscription rules: applyEvent(current, event) and hasAccess(entitlement, now)
  src/app.ts           routes and the webhook receiver
  src/signature.ts     HMAC-SHA256 sign and verify (Web Crypto)
  src/repo.ts          storage interface: D1 in production, in-memory in the tests
  test/                21 tests (vitest)
scripts/smoke.sh       end-to-end check against a running copy
```

| Route | What it does |
|---|---|
| `GET /api/me?user=` | Entitlement, the plant list (locked items stripped on the server) and the last 30 webhook events |
| `POST /api/webhooks/store` | The receiver a store, or a service in front of the stores, would call. Needs `x-store-signature` |
| `POST /api/sim` | Demo only. Plays the store: builds an event, signs it and delivers it through the same receiver |
| `POST /api/reset` | Clears one demo session |
| `GET /api/health` | Health check |

The receiver, in order: verify the signature on the raw body, validate the shape, insert the event id (primary key, so a retry stops here), apply the rules, then save with `WHERE last_event_at_ms <= excluded.last_event_at_ms` so two events racing each other cannot leave the older one on top.

## What is faked or left out

- **No real purchase.** There is no App Store or Google Play call, no card and no money. The buttons play the store. Prices are made up.
- **The event format is simplified.** Real App Store Server Notifications are signed JWS payloads and Google uses Pub/Sub messages; RevenueCat sends its own JSON. Each needs a small adapter that maps to the six event types used here. The rules and the storage stay the same.
- **No sign-in.** A random id stored on the device stands in for a user.
- **D1 (SQLite) instead of PostgreSQL**, so the demo can run on a free Worker. The two SQL statements that matter (`INSERT OR IGNORE` and the guarded upsert) have direct PostgreSQL equivalents (`ON CONFLICT DO NOTHING`, `ON CONFLICT DO UPDATE ... WHERE`).
- **The app was checked as a web build only.** It is a standard Expo project and `npx expo start` runs it in Expo Go, but I have not run this build on a physical phone.
- All plants and jobs are demo data.

## Run it

```bash
# API and tests
cd api
npm install
npm test                 # 21 tests
echo 'WEBHOOK_SECRET=local-dev-secret' > .dev.vars
npx wrangler d1 migrations apply poc-plant-care-subs --local

# App (web build served by the Worker)
cd ../app
npm install
npm run build:web
cd ../api && npx wrangler dev          # http://localhost:8787
../scripts/smoke.sh http://localhost:8787

# App on a phone
cd ../app && npx expo start            # scan the QR code in Expo Go; it calls the live API
```

Built by Hassan Abrar, [hassanabrar.com](https://hassanabrar.com)
