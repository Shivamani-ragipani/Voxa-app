# Voxa — Hold to talk

An original, voice-only walkie-talkie for real friends. Open the app, see your circle, hold a friend to talk. No feeds, no public profiles, no discovery, no contact import, no text chat, no video, no voicemail, no recordings or transcripts. **Not affiliated with Ten Ten** — brand, name, copy and assets are original. The Instagram reel supplied was used only as a general UI-motion reference (large tactile surfaces, instant press feedback); no assets were copied.

## Run it
```bash
npm install
cp .env.example .env        # and client/.env.example -> client/.env
npm run dev                 # client :5173, server :8787
```
Demo mode is on by default (`VITE_DEMO_MODE=true`, no Supabase keys): sign up with any email, you get a PIN, and a seeded circle (Maya, Arjun, Sana, Leo) plus one request (Priya) so every screen works immediately. State persists in localStorage. Set real Supabase values and `VITE_DEMO_MODE=false` for production auth/data.

Checks: `npm run lint` · `npm run typecheck` · `npm test` (9 tests) · `npm run build` — all passing at delivery.

## Architecture
- **client/** — React 18, Vite, TypeScript, Tailwind, React Router v6, React Query, React Hook Form + Zod, Framer Motion. Capacitor 6 for Android/iOS (`npx cap add android`, `npx cap add ios`, then `npm run build && npx cap sync`).
- **server/** — Express + `ws` signaling, helmet, CORS allowlist, express-rate-limit, Zod on every route, Supabase-JWT middleware, pino logging, short-lived TURN credentials.
- **shared/** — PIN generation + friendship/talk/poke rules, shared by client, server and tests (single source of truth).
- **supabase/migrations/001_init.sql** — profiles, friendships, push_tokens, pokes + RLS on every table + a friend-safe view (name/photo/status only — never PIN or email) + `delete_my_account()` hard delete.

## How talking works
Hold a friend → `getUserMedia` (audio only, echo/noise control) → `RTCPeerConnection` (Opus) → signaling over the server WebSocket → peer-to-peer where NAT allows, TURN relay otherwise. Release stops the stream and closes tracks. Slide up past the detent (with haptic) locks hands-free; tap ends. The orb's waveform ring and ripples are driven by a live `AnalyserNode` on the real mic level — and by incoming level on receive. Connection state is explicit: connecting / live / **reconnecting** (ICE restart) / denied, with a signal-quality badge. Mic denial, offline, backgrounding, and headset/Bluetooth route changes (`devicechange`) all have handled states. Server re-checks every talk/poke: accepted friends only, not blocked, not muted, not DND. Pokes are rate-limited (server: 6/min + 3/30s per pair; playful variants: hey, yo, psst, knock, buzz, wave).

PINs: 8 chars, unambiguous alphabet (no 0/O/1/I/L), `crypto.getRandomValues`, unique index. PIN lookup is rate-limited (10/min) and returns the **same response whether or not the PIN exists**, to prevent enumeration. Rotating a PIN replaces it immediately — the old one stops working.

## TURN setup (required for calls across NATs / mobile networks)
1. Run coturn (or use a hosted TURN): `turnserver -a --use-auth-secret --static-auth-secret=$TURN_SECRET --realm=voxa.app`
2. Set server env: `TURN_URLS=turn:your-turn-host:3478`, `TURN_SECRET=...`, `TURN_TTL_SECONDS=3600`.
3. The server issues per-user, short-lived credentials (HMAC-SHA1, coturn `use-auth-secret` format) from `GET /api/turn-credentials`. Never ship a static TURN password to the client.

## Supabase setup
Create a project → SQL editor → run `supabase/migrations/001_init.sql` → enable Email auth (confirm email on, password reset on) → create a public `avatars` Storage bucket → put URL/anon key in `client/.env`, service role + JWT secret in server env only.

## Push (wake the phone)
`client/src/lib/native.ts` wires Capacitor Push (FCM on Android, APNs on iOS): request permission, register, store the token in `push_tokens`. Send incoming-talk pushes as **high-priority** (Android `priority: high` data message / iOS `apns-priority: 10` with alert) so a blast can wake the device; tapping deep-links to `/talk/:friendId`. Background audio / Android foreground service: keep the Capacitor app in `audio` background mode (iOS `UIBackgroundModes: [audio]`) and start an Android foreground service of type `microphone` while a locked talk is active — declared in the native projects after `cap add`.

## Play / App Store release checklist
- [ ] Real Supabase project, RLS verified, email verification + reset tested
- [ ] coturn (or hosted TURN) live, calls tested Wi-Fi ↔ 5G, both directions
- [ ] FCM + APNs keys uploaded, wake-from-push tested on a real device, app killed
- [ ] Mic permission denial, Bluetooth/headset switching, incoming call interruption tested
- [ ] Privacy policy + Terms URLs live (in-app copies in Settings)
- [ ] Google Play: in-app account deletion (Settings → Delete account) ✓, Data Safety form (below), target API current, signed AAB
- [ ] App Store: `NSMicrophoneUsageDescription`, audio background mode, account deletion ✓, privacy nutrition labels matching Data Safety below
- [ ] Store screenshots, support email, age rating

## Data Safety summary (for Play / App Store forms)
Collected: email (account), display name + optional photo (app functionality), PIN + friendship graph (app functionality), push token (notifications). **Audio is never collected, recorded, stored, or shared** — it streams peer-to-peer/relay in real time only. No ads, no analytics SDKs, no data sold or shared. All account data is deleted on in-app account deletion.

## Assumptions
1. `{APP_NAME}` was a placeholder — the app is named **Voxa** (original brand).
2. Demo mode with a seeded local circle ships by default so the app is fully usable/testable with zero external accounts; production wiring (Supabase Auth/DB/Storage, coturn, FCM/APNs) is code-complete but needs the operator's own project keys — no third-party account can be created on the user's behalf.
3. The server's demo in-memory store mirrors the Supabase schema/rules; in production the same checks run against Supabase (RLS + the shared `canTalk`/`canPoke` rules).
4. Silent status = reachable later (talks queue as a missed nudge, pokes allowed); DND = nothing gets through. This matches "Silent (reachable later), DND (stronger)".
5. Native Android/iOS projects are generated with `cap add` at release time (standard Capacitor flow) rather than committed, so they always match the installed Capacitor version.

## Self-review against the spec
All screens present: Splash, Sign up, Log in, Create profile, Your PIN (copy/share), Home circle, Add by PIN, Requests, Talk (full-screen orb), Settings, Blocked list, Privacy/Terms, plus empty/error/offline/denied states. Voice-only enforced in code (`video:false`, no chat/voicemail UI anywhere). Palette and type exactly as specified (Deep Harbor, Slate Glass, Mist, Transmit Cyan, On-Air Magenta, Lock Amber; Bricolage Grotesque + DM Sans). Motion is state-driven only: mic-level waveform ring, transmit ripples, slide-to-lock with haptic detent, poke feedback, reduced-motion respected. 48px targets, visible focus, AA contrast on Harbor. Tests cover PIN generation, friendship rules, and talk authorization. CI runs lint, typecheck, test, build.

## UI/UX pass v1.1 — premium + smooth (2026-11-26)
One motion system everywhere: ease `cubic-bezier(0.22,1,0.36,1)` + soft springs (stiffness 260 / damping 28), transform/opacity/filter only, `prefers-reduced-motion` respected. Liquid-glass surfaces (layered translucency, top light edge, deep soft shadows, backdrop blur) on the original Deep Harbor palette; a living ambient background of two slow signal blooms; page transitions (fade + 14px rise + de-blur) via AnimatePresence; a sliding-thumb status segmented control (`layoutId`); staggered friend cards with spring press (0.955) and a 6-particle poke burst; shimmer skeletons. The orb was rebuilt: layered glass core with specular highlight and state-coloured glow, 36-bar waveform ring, expanding transmit ripples, an amber slide-to-lock progress arc with two haptic detents, and status text that crossfades. Mic level is now buttery: AnalyserNode smoothing (0.82) plus fast-attack / gentle-release exponential smoothing in `useVoice`, and a Framer spring on top — no jitter, no steps. Talk screen adds an ambient on-air glow, a live timer, and animated signal bars. Guidance applied from the installed UI/UX Pro Max and Motion Design skills (liquid glass, haptics sparingly, immediate press feedback, one easing family).

## E2E pass v1.2 — bugs found & fixed (2026-11-26)
Tested end to end: 18 automated tests (9 rule unit tests + 9 live HTTP API integration tests against the real Express app), lint, typecheck, full production build, plus a browser-driven flow on the live preview.
Bugs found by the audit and fixed:
1. **Slide-to-lock race (Talk)** — pointer-up fired before the drag ended and killed the stream a moment before the lock engaged. The orb now defers the end when a slide is in progress and lets the drag-end decide: lock, or end.
2. **Mic lifecycle leak** — every hold created a new AudioContext and peer connection with no guard against double-start. Start is now guarded, and stop closes the stream, peer connection and audio context.
3. **DND/muted friends could still be talked to from the client** — the Talk screen now disables the orb with a plain explanation for Do-not-disturb and muted friends (the server already enforced this; now the UI matches).
4. **Poke spam** — client pokes were unlimited. Now a 10-second per-friend cooldown with a friendly message (server keeps its own 3-per-30s + rate limits).
5. **Add-by-PIN accepted anything** — now strict PIN validation (unambiguous alphabet), adding your own PIN is rejected, duplicates are rejected, and the flow is request → accept (demo mode simulates the friend accepting after ~6s; production waits on the recipient's Requests screen, as on the server).
6. **Log in created accounts silently** — log in now requires an existing account and says so ("No account for that email yet — sign up first"); sign up registers the account. Your PIN survives log out/in.
7. **Server talk/poke checks were stubs** — the server now has a real store (profiles, PIN index, friendships) mirroring the Supabase schema: PIN lookup creates a pending request only when the PIN is real while returning the identical enumeration-safe response either way; accept/block endpoints added; talk authorization and pokes enforce accepted-friend, blocked, muted and DND rules against live data; duplicate PIN registration returns 409.
8. **Signaling relayed anything to anyone** — the WebSocket relay now only forwards allowlisted message types (offer/answer/ice/poke/talk-start/talk-end/ring-stop), only between accepted friends, with a 64KB payload cap and a per-connection rate limit.
9. **Server entry point listened on import** — split into `app.ts` (testable, no side effects) and `index.ts` (HTTP + WebSocket + listen), and unknown API routes return JSON 404s.
Known production steps that remain operator-side (unchanged): your own Supabase project, coturn, and FCM/APNs keys — see the setup sections above.

## Live Supabase project (wired 2026-11-26)
Project: `gahpufnveziatcmrpqtw.supabase.co`. Client env (`client/.env`) carries the URL + publishable key with `VITE_DEMO_MODE=false`; the client now bootstraps the user's profile (generating a unique PIN), and syncs friends, requests, blocked, status, mute, PIN rotation and account deletion against Supabase with RLS. The server verifies Supabase JWTs via the project JWKS (ES256) — set `SUPABASE_JWKS_URL` in the server env; no shared secret is needed, and dev tokens stop working the moment JWKS is configured (smoke-tested: garbage and dev tokens both return 401). The secret key is held in secure storage, never in the repo.
**One step only the project owner can do:** create the tables. Supabase dashboard → SQL Editor → paste `supabase/RUN_THIS_IN_SQL_EDITOR.sql` (migrations 001+002 combined: schema, RLS, PIN-lookup RPC, avatars bucket) → Run. Until that runs, REST answers `PGRST205 (table not found)` and the app cannot load profiles — this was verified against the live project on 2026-11-26 (JWKS and Auth settings respond correctly).

## Project switch (2026-11-26)
The active Supabase project is now **fptplpkkukpyploqmcdx** ("Walkie-talkie"). Client and server configs point there. The database setup for this project is the v3 SQL (Part 1 core + Part 2 storage) — run it in THIS project's SQL Editor. Note: this project has email confirmation ON; for testing you can disable it under Authentication -> Providers -> Email.

## Live E2E verification (2026-11-26, Walkie-Talkie project)
Full end-to-end test against the LIVE Supabase project passed: admin-created confirmed users, sign-in, profile + PIN creation, duplicate-PIN rejection (409), stranger invisibility, PIN lookup RPC (hit + enumeration-safe miss), friend request, pending visibility, poke blocked pre-accept (403) and delivered post-accept, status change, PIN rotation (old PIN dead, new PIN live), cross-user edit protection, and cascade cleanup on account deletion. Signaling server verified against the same project: no token 401, real user token 200 on /api/turn-credentials, garbage token 401. Fixes from this pass: added server/.env (server reads its own .env, not the repo-root one) and SUPABASE_JWKS_URL to render.yaml (production auth would otherwise report "Auth not configured"). Remaining launch items are operator-side only: a coturn TURN server (TURN_URLS/TURN_SECRET), FCM/APNs keys for native push, and turning email confirmation back ON for public launch if desired.
