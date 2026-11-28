# Voxa deployment — who fills what, and where

## Values YOU must provide

| Value | Where it goes | Notes |
|---|---|---|
| Backend public URL (e.g. `https://api.your-domain.com`) | Option A: `client/.env.production` -> `VITE_BACKEND_URL`, then rebuild. Option B: inside the installed app, **Settings -> Backend URL** (stored on the phone, no rebuild) | Must be HTTPS/WSS in production — Android blocks cleartext. Every user must use the same backend. |
| Supabase URL + publishable key | Already set in `client/.env.production` (live "Walkie-Talkie" project) | Safe to ship in the app. Never put the secret key in the app. |
| Supabase secret key (`sb_secret_...`) | Backend host env only (if your backend jobs need admin access) | Never in the app, never in git. |
| Backend env: `SUPABASE_JWKS_URL` | Your server host (see `render.yaml`) | `https://fptplpkkukpyploqmcdx.supabase.co/auth/v1/.well-known/jwks.json` — without it, logins fail with "Auth not configured". |
| Backend env: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Your server host | Service role key lets the signaling server verify friendships against Supabase before relaying voice. |
| TURN (recommended, own free account) | Backend env: `CLOUDFLARE_TURN_KEY_ID` + `CLOUDFLARE_TURN_API_TOKEN` from dash.cloudflare.com → Realtime → TURN → Create key | Cloudflare TURN: first 1,000 GB/month free. Backend mints short-lived (24h) credentials; the token never reaches the app. Account signup needs no card; Realtime activation may ask for a payment method with $0.00 due — owner's choice. Failure falls back to STUN-only gracefully (verified 2026-11-28). |
| TURN (no-signup fallback) | Backend env: `TURN_URLS=turn:openrelay.metered.ca:80,turn:openrelay.metered.ca:443,turns:openrelay.metered.ca:443?transport=tcp`, `TURN_STATIC_USERNAME=openrelayproject`, `TURN_STATIC_CREDENTIAL=openrelayproject` | Metered Open Relay's free public TURN (20 GB/month). No server to run. Verified working 2026-11-27. |
| TURN (own server, later) | Backend env: `TURN_URLS` + `TURN_SECRET` | Your own coturn with use-auth-secret. Without any TURN, calls work on many Wi-Fi networks but can fail behind strict mobile NATs. |
| FCM (Android push) | Firebase console -> download `google-services.json` into `client/android/app/`; server key in your backend for sending | Required for incoming talks to wake a phone whose app is closed. Without it, talks only arrive while the app is open. |
| APNs key (iOS, later) | Apple developer account + backend | Only needed for the iOS build. |

## Backend deploy (your job — nothing here was deployed for you)
Deploy `server/` anywhere that runs Node 20+ and WebSockets (Render blueprint in `render.yaml`, or a VPS + pm2 + nginx WSS proxy). Set the env vars above, `NODE_ENV=production`, and point your domain at it. Health check: `GET /health` -> `{"ok":true}`.

## Signing key (already created — guard it)
- Location: `~/workspace/voxa-signing/voxa-release.keystore`, alias `voxa`, password inside `KEYSTORE-README.txt` in the same folder.
- `client/android/keystore.properties` points Gradle at a copy of the keystore. Both are excluded from the app source zip.
- Rules: back the keystore + password up in two places; never share them; never regenerate — Android refuses updates signed with a different key, and the Play Store identity is bound to it forever.

## Build commands (exact)
```bash
cd voxa
./build-apk.sh
# outputs: ~/workspace/your_files/Voxa.apk  (shareable, signed)
#          ~/workspace/your_files/Voxa.aab  (Play Store bundle)
```
Manual equivalent:
```bash
cd client && npm run build && npx cap sync android
cd android && ./gradlew assembleRelease bundleRelease
# APK: android/app/build/outputs/apk/release/app-release.apk
# AAB: android/app/build/outputs/bundle/release/app-release.aab
```

## Play Store (later, short version)
1. Pay the one-time $25 Google Play developer fee, create the app listing.
2. Upload `Voxa.aab` (already signed with the same key; enroll in Play App Signing and register the keystore's SHA-1/SHA-256 from `keytool -list -v -keystore voxa-release.keystore`).
3. You'll need: store listing text + screenshots, a privacy policy URL, content rating questionnaire, Data Safety form (Voxa collects email, name, photo, voice-in-transit — never stored), target audience, and a test account for review.
4. Foreground-service/microphone declarations may be reviewed — keep the permission justifications from INSTALL.md handy.

## Updates (1.3.3 — reliability + performance pass, 2026-11-28)

- **SQL v6 (run once, owner):** `supabase/v6_realtime.sql` adds `friendships` and `profiles` to the `supabase_realtime` publication. The app subscribes to those tables for live friend requests, accepts, and presence. Safe to re-run. Without it, the client falls back to foreground polling (~20 s) — functional, just not instant.
- **App-open warm-up:** on sign-in the app refreshes its Supabase session if needed, pings `GET /health` (wakes the free Render service in the background), and prefetches TURN credentials (cached client-side for 30 min). Expect one `/health` hit per app open in the Render logs — that is this, working as intended.
- **Voice sessions are warm:** opening a friend's Talk screen negotiates the peer connection up front; a press only unmutes. Opus is tuned to 32 kbps with in-band FEC; the receiver requests an ~80 ms jitter buffer; ICE failures trigger a real re-offer (ICE restart). The signaling socket now auto-reconnects with backoff and on network regain.
- **Performance:** fonts are self-hosted (no Google Fonts requests at runtime), avatars ship as WebP, the animated blurred background layers are static (same look, no per-frame re-raster under the glass cards), and friend cards are memoised. The client intentionally ships as one bundle: per-route chunks previously failed to load on a device WebView and blanked screens; the bundle is small and loads from on-device storage.

## Updates (2026-11-27 production pass)

- **Optional SQL v4** — run `supabase/v4_blocked_by.sql` in the SQL Editor (one line, safe to re-run). It adds a `blocked_by` column so your Blocked list only ever shows people *you* blocked. The app works without it and starts using it automatically once it exists.
- Pokes now travel over the signaling socket and are enforced server-side (accepted friends only, never to someone on Do not disturb who has muted you). The voice relay enforces the same rules for talk, not just friendship.
- Settings gained real, working controls: password change goes through Supabase Auth, notification switches persist and apply, and changing the backend URL reconnects voice immediately.

> **Update 2026-11-28 (checked):** Cloudflare Realtime/TURN activation *does* ask for a payment method on file, even though the Cloudflare account itself is card-free and the first 1,000 GB is $0. If you don't want to add a card, use **ExpressTURN** instead: expressturn.com free plan is 1,000 GB/month, no payment method reported by multiple sources, with your own fixed username/password. In Render set `TURN_URLS=turn:free.expressturn.com:3478` (use the exact URLs from your ExpressTURN dashboard), `TURN_STATIC_USERNAME=<your username>`, `TURN_STATIC_CREDENTIAL=<your password>`, and leave the Cloudflare vars blank. Voxa's backend already supports this static mode — no rebuild needed. Caveat: ExpressTURN is a smaller provider and some users report occasional unavailability.
