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

## Updates (1.3.5 — relay root-cause + poke push, 2026-11-28)

- **THE voice bug was the relay's database access from Render.** Proven live: two verified accepted-friend accounts connected to the production relay and exchanged offer/answer/ICE/poke — **zero messages were delivered**, while `/health` stayed green (it only checks the env vars *exist*). The relay authorises every message by looking the friendship up in Supabase with `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` from Render env, and fails *closed* (drops silently) when that lookup fails or finds nothing. **Owner check (2 minutes, Render → Environment):** `SUPABASE_URL` must be `https://fptplpkkukpyploqmcdx.supabase.co` and `SUPABASE_SERVICE_ROLE_KEY` must be the secret/service-role key **of that same project** (Supabase → Walkie-Talkie project → Project Settings → API keys). A key from the old project, the publishable key, or a truncated paste produces exactly this failure. Fix the values, save (Render redeploys), then test.
- **The relay now logs everything** (Render → Logs): `signal connected/disconnected`, `signal relayed`, `signal dropped` with a reason (`not_friends`, `dnd`, `muted`, `target_offline`, …), and pair-lookup failures with their HTTP status. If voice ever breaks again, the logs say which step and why.
- **Server also fixed for `sb_secret_` keys**: they now go in the `apikey` header only (mirroring one into `Authorization` makes PostgREST reject it as a malformed JWT — another way the lookup could 401).
- **Client**: ICE candidates are always sent over the *current* signaling socket (a captured socket reference could silently discard them after a reconnect). Debug panel now also opens by long-pressing the **orb area** (900 ms), not just the name card.
- **Poke push (FCM) — owner setup, one time:**
  1. Go to console.firebase.google.com → **Add project** (any name, e.g. Voxa) → create (Analytics not required).
  2. In the project: **Add app → Android**, package name **`app.voxa`**, nickname Voxa → Register app → **Download google-services.json** → put the file at **`client/android/app/google-services.json`** in the project (the Gradle build picks it up automatically; without it the build still works, push just stays off).
  3. Firebase Console → **Project settings → Service accounts → Generate new private key** → a JSON file downloads. In **Render → Environment**, add `FIREBASE_SERVICE_ACCOUNT_JSON` = the file's entire contents pasted as one value.
  4. In `client/.env.production` set **`VITE_PUSH_ENABLED=true`**, then rebuild the APK and reinstall on both phones (each phone registers its push token on first open; the app saves it to the `push_tokens` table).
  5. Test: poke from phone 1 with phone 2's app backgrounded/locked — a heads-up notification ("…poked you") should arrive on the `voxa_alerts` channel. Render logs show `poke push` with `push: "sent"` (or the skip reason). In-app pokes (app open) arrive over the socket instantly, as before — no FCM needed for those.

## Updates (1.3.4 — voice pipeline pass, 2026-11-28)

- **No SQL needed for 1.3.4.** (v6 from 1.3.3 is still required for live friend requests.)
- **Server change — redeploy the backend:** the signaling relay no longer caches a *failed* friendship lookup (one slow Supabase response used to silently eat offers/answers for 5 s), and retries the lookup once before dropping a message. Push the repo and let Render redeploy, or it keeps running the old relay.
- **ExpressTURN — the exact Render variables** (Environment tab): `TURN_URLS=turn:free.expressturn.com:3478`, `TURN_STATIC_USERNAME=<the fixed username from your ExpressTURN dashboard>`, `TURN_STATIC_CREDENTIAL=<the fixed password from your ExpressTURN dashboard>`. `TURN_SECRET` must be **empty** (that's the coturn HMAC scheme — ExpressTURN rejects those credentials) and both `CLOUDFLARE_TURN_*` must be **empty** (Cloudflare takes precedence if set). Credentials are served only to logged-in users via `GET /api/turn-credentials`; they are never in the app.
- **Incoming voice is now answered at app level**: any signed-in phone auto-answers a friend's talk on any screen (previously only while sitting on that friend's Talk screen — the main cause of senders stuck on "Connecting…"). Pressing the orb re-offers if the earlier offer went unanswered, retries once at 8 s, and shows a clear failure at 16 s instead of spinning forever.
- **Loud incoming voice (native):** a small Android plugin (AudioRoute) engages while a friend talks — voice-communication audio mode, audio focus, loudspeaker unless a headset/Bluetooth device is connected — and with **Settings → Voice → Always play loud** (on by default) raises playback volume to max, restoring the user's volumes afterwards. The WebView is also set to allow media playback without a user gesture, so a talk can start playing on the home screen. **Android limits that remain:** silent mode and Do Not Disturb cannot be overridden by any app — Voxa detects silent mode, warns on screen, and vibrates instead. Background/locked-screen reception still depends on the app process staying alive (no push/FCM yet).
- **Debug panel:** long-press the friend's name card on the Talk screen — live signaling/ICE/connection/candidate-pair/mic/packet/player diagnostics for both phones (credential values are never shown, only present/missing).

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

---

## 1.3.6 — dock, smoothness, poke fun (2026-11-28)

- **Relay FIXED and proven**: the Render SUPABASE_SERVICE_ROLE_KEY now
  belongs to this project; a two-account live test delivered offer,
  answer, ICE and poke end to end.
- **Talk popup bug**: the debug panel no longer opens from the orb area
  (holding to talk is a long press). Name-card long-press only.
- **Bottom dock**: Home · Requests (badge) · + (Add by PIN) · Settings,
  sliding highlight, hidden on the Talk screen.
- **Smoothness**: page transitions no longer animate a full-screen blur
  filter and are ~40% faster; friend cards use glass-lite (no backdrop
  sampling) — same look, full-frame-rate scroll.
- **Pokes**: push notification now carries the poke's own line
  ("Yo!", "Knock knock", …) with the sender's name; the in-app banner
  wiggles and has a **Poke back** button.
- **Push is now ON**: google-services.json is in the Android app and
  VITE_PUSH_ENABLED=true. One step remains for background pokes:
  Render env FIREBASE_SERVICE_ACCOUNT_JSON (see section above).

---

## 1.3.7 — fast connects + real presence (2026-11-28)

- **Presence (needs `supabase/v7_presence.sql`, run once)**: profiles
  gain `last_seen`; the app heartbeats it every 30 s in the
  foreground; a friend shows Online only while their heartbeat is
  fresh (< 75 s), otherwise **Offline** (grey dot) on Home and Talk.
  The client degrades gracefully before v7 is run.
- **Connect speed**: ICE config is persisted across restarts and a
  caller never waits more than ~1.5 s for it; prepare() no longer
  blocks on the WebSocket handshake (sends ensure the socket per
  message, ICE gathers in parallel); an unanswered screen-open offer
  re-offers itself at 7 s and whenever the friend comes online;
  warmup pings /health every 10 min while the app is visible so the
  free backend stays awake during use.
- **Instant Home**: the circle is cached on-device and painted
  immediately on open, then refreshed by sync.
- Talk shows "Offline" (with an explainer banner) instead of an
  endless "Connecting…" when the friend isn't in the app.

---

## 1.4.0 — voice core overhaul (2026-11-28)

- **Warm TX pool** (`client/src/lib/txPool.ts`): a ready peer
  connection per online friend from sign-in (shared mic, cloned
  per-friend tracks). Press = unmute + talk-start; the per-screen
  negotiation of 1.3.x is gone. `useVoice` is now a thin adapter.
- **Talk sessions** (`shared/src/talkSession.ts`, unit-tested):
  session ids + 2 s heartbeats (`talk-ping`, newly allow-listed on
  the relay); the receiver shows "Receiving" only while the session
  is fed by heartbeats and real audio packets; talk-end,
  peer-offline, a 3 s audio stall, or 4 s of silence clear it.
- **Relay**: pair-check cache 5 s → 30 s with `pairCache`/`pairMs`
  in every relay log line; on disconnect the server broadcasts
  `peer-offline` to accepted friends; a talk-start to an offline
  phone fires an FCM wake ("X is talking", ≤1 per 30 s per pair).
- **/health** now checks the database (15 s cache) and reports
  `db: up|down|unconfigured` alongside `relay`.
- **Latency**: RX jitter target 80 → 50 ms; debug panel gained a
  "Last talk timeline" (press → offer → answer → ICE → first audio).
- **Battery**: AudioRoute plugin gained the battery-exemption ask;
  Settings → Voice shows "Stay reachable in the background".
- Server must be redeployed for the relay changes (talk-ping would
  be dropped by the old allow-list; everything else degrades
  gracefully). No new env vars, no SQL.

---

## 1.5.0 (2026-11-28) — background live voice, notifications rebuilt, echo guard

**Server changes need a push + Render redeploy BEFORE the 1.5.0 app is used for notification tests** (new social-push endpoint, preference gate, new channels/copy in pushes). No new Render env vars. No new SQL.

What shipped:
- **Listening foreground service (native)**: started as the app is backgrounded (legal foreground start on Android 12–15), `mediaPlayback` type + `FOREGROUND_SERVICE_MEDIA_PLAYBACK` permission, low silent ongoing notification on the `voxa_listening` channel with a Stop action, partial wake lock (4 h safety cap). Keeps the process/WebView/socket alive so backgrounded/locked (not killed) phones PLAY talks live. Toggle: Settings → Notifications → "Keep listening in the background" (default on).
- **From killed**: unchanged platform truth — FCM "X is live · Tap to listen" → Talk screen (MainActivity now `showWhenLocked`/`turnScreenOn`); if the talk already ended, "X was talking a moment ago" + one-tap Poke back.
- **Channels**: `voxa_talk` (high), `voxa_pokes` (high), `voxa_social` (default), `voxa_listening` (low/silent); legacy `voxa_alerts` still created. Per-friend collapse (`tag` + `collapse_key` per friend+kind) — one notification per friend per kind, updated in place.
- **New copy**: talk "X is live / Tap to listen"; poke "X poked you 👋"; request "X wants to join your circle"; accepted "X accepted your request / You can talk now — say hi".
- **Social pushes**: client reports request/accept to `POST /api/social-push`; server verifies the pair state and the recipient's offline-ness before pushing (new in index.ts).
- **Preference gate (server)**: the app sends `notif-prefs` on socket open and on every Settings change; `pushAllowed()` enforces per-type toggles + quiet hours (user-local, tz offset sent by client) for talk/poke/social pushes. Logs show `push:"skipped" reason:"quiet_hours"|"pokes_off"|…`.
- **Echo**: constraints audited (AEC/NS/AGC on); simultaneous-talk ducking (incoming level 0.6 while both live).
- **Orb/Talk**: level bars moved to the orb's lower third (no more text overlap), press-in 0.965 scale, new header states (Getting ready… / Ready / Live / Receiving / Waking them up… / Couldn't connect + Retry), offline copy "X's phone is asleep…".
- Tests: 34/34 (4 new notifPrefs). ListeningService.java compile-verified against android.jar. Full report: TEST-REPORT-1.5.0.md.

---

## 1.5.1 (2026-11-28) — stuck "is talking" regression fix

Root cause: Opus DTX is off, so a muted track streams silence RTP forever; the receiver's session machine let those packets refresh the signal clock and adopted media sessions unconditionally — a lost talk-end made "X is talking" immortal, and the 1.5 ListeningService kept the poisoned warm connection alive in the background. Fixes: packets no longer refresh the signal clock; media adoption fenced to signal-opened sessions; **server-owned talk sessions** (serverTalkSessions.ts) with 3 s heartbeat expiry + talk-expired broadcasts on expiry/disconnect; talk pushes carry sess+ts (stale/ended ignored client-side); **auto-listen behind the VOXA_AUTO_LISTEN flag (default OFF)** via GET /api/flags — safe mode is notification→tap→talk screen. Tests 52/52 incl. a 17-test regression suite. Full report: TEST-REPORT-1.5.1.md.

---

## 1.6.0 (2026-11-29) — ghost talking, reopen voice, echo/latency

Bug A's real root: rxEngine's `beginTalk()` was called from `pc.ontrack` — a warm connection's muted track arriving set the UI "talking" with NO session, so no expiry could clear it (why 1.5.1's packet fix didn't cure it on device). Fix: UI is a pure function of `TalkSessions.visible(now)` (session + audio seen + not expired), evaluated every 500 ms; ontrack only attaches the stream. Bug B: server now broadcasts **peer-online** on connect (pool rebuilds from scratch, debounced), connections carry **generation IDs** (stale signaling ignored), zombie-PC health checks (bytes frozen while talking → rebuild), ICE-failed → full rebuild, press retries at 2 s/6 s with specific error reasons, **late join** via talk-live (deferred 600 ms — sends inside the connection event get dropped by ws; sessions survive a receiver disconnect only while the sender heartbeats). Server socket keepalive ping 25 s. Bug C: transmitting mutes incoming audio outright (half-duplex); debug panel shows RTT/jitter/jitter-buffer/loss + **Copy diagnostics** (200 events). ListeningService now mediaPlayback|microphone types. Push-started FGS remains unbuilt (needs a native FCM service; Capacitor plugin can't start ours) — stated honestly in TEST-REPORT-1.6.0.md. Tests **61/61** incl. gate+fuzz (300 streams) and a chaos harness (duplicates, late ends, kills, reconnects). Full report: TEST-REPORT-1.6.0.md.

---

## 1.7.0 (2026-11-29) — talk-back floor rules, native wake, version handshake

Bug 1 root: the 1.6.0 anti-echo rule set the incoming audio element volume to **0** while transmitting — a friend who kept holding could never hear a talk-back. Fix: shared `floor.ts` (duck 0.35 never 0; receiving never gates TX; a LOCKED talk yields when the same peer cuts in with real audio — rxEngine calls pool stopTalk, Talk syncs its lock UI). Also fixed: mid-talk rebuildPeer replaced the mic track with a disabled clone and never re-enabled it (silent dead talk) — rebuilds now preserve the talk + re-announce the same session. Bug 2: talk push is now **data-only** (`buildTalkWakeMessage`, no notification payload) → native **VoxaMessagingService** (extends the Capacitor plugin's service; plugin service removed via manifest tools:node="remove") drops wakes >15s old and starts ListeningService ACTION_WAKE → high-importance **full-screen-intent** notification opens MainActivity over the lock screen; JS late-join (talk-live) does the rest. Sender **pre-roll**: mic → AudioContext → destination stream + 3s `PreRollBuffer` ring; replayed at 1.25× on connect. Server receipts: talk-wake status to the sender (sent/no_tokens/not_configured/held_by_prefs/failed). Bug 3/Step 0: **hello/welcome handshake** (appVersion + PROTOCOL_VERSION=3; server SERVER_VERSION in server/src/version.ts), mismatch logged + shown in debug panel (Versions section; panel also gained TX bytes/packets). /health + /api/flags print serverVersion+protocol — **/api/flags had NEVER been reachable** (registered after createApp's 404 handler; silently 404'd since 1.5.1, clients defaulted) — moved into createApp. Manifest: USE_FULL_SCREEN_INTENT; Settings gained "Wake my phone for talks" (AudioRoutePlugin.openNotificationSettings). LiveKit evaluated: Cloud Build free = 5,000 participant-min/mo hard cap; self-host impossible on Render free (no UDP) — stay on current stack (report has numbers). Tests **74/74** incl. floor/preroll 8, handshake/wake 4, chaos both-press. VOXA_AUTO_LISTEN stays OFF (unrelated to wake path).

---

## 1.7.1 (2026-11-29) — release build fix (Firebase classpath) + Wi-Fi smoothness

Kabir's 1.7.0 build failed at `:app:compileReleaseJavaWithJavac` (6 errors in VoxaMessagingService.java). **Root cause verified from the plugin's own build.gradle:** @capacitor/push-notifications declares firebase-messaging with `implementation` scope → not exposed to the app module's compile classpath; 1.7.0's VoxaMessagingService was the first app-module code touching Firebase classes directly. Fix: app/build.gradle declares `implementation platform("com.google.firebase:firebase-bom:$firebaseBomVersion")` (BoM 33.1.2 in variables.gradle → messaging 24.0.0) + `implementation "com.google.firebase:firebase-messaging"`. Extending the plugin's MessagingService was correct; dual MESSAGING_EVENT services were already handled via tools:node="remove". ProGuard keep rules added (minify still off). Wi-Fi: AudioRoutePlugin.engage now takes a **WifiLock** (FULL_LOW_LATENCY API 29+, else FULL_HIGH_PERF) released on release(); ListeningService holds one too; manifest + ACCESS_WIFI_STATE/CHANGE_WIFI_STATE. Opus minptime 10→20ms. **Adaptive jitter buffer**: shared `jitterBufferTargetMs` (30–120ms from measured jitter), applied per stats tick in rxEngine. ICE: iceCandidatePoolSize 4, transport policy untouched (host wins by default priority). New `wifiSim.test.ts`: good Wi-Fi modeled mouth-to-ear 52ms, late 0%; congested adaptive late 0.03% vs fixed-30ms 7.7%; 5% loss → 0.30% glitches via FEC model. Legacy supabase/v2/01_core.sql marked DO NOT RUN ($$; superseded by v3). npm audit blocked by sandbox registry policy (policy_denied) — Kabir to run on laptop. Tests **78/78**, typecheck 0, lint clean, build ✓, all 4 native classes javac-verified vs android.jar (stubs for Firebase/Capacitor). **Gradle still cannot run in sandbox** (daemon comms blocked + wrapper SSL) and adb shows no device — APK/AAB/signature verification remain Kabir's ./build-apk.sh run. versionCode 18 / 1.7.1 (APP_VERSION + SERVER_VERSION bumped together, protocol stays 3).

---

## 1.8.0 (2026-12-05) — Offline Mode: no internet, no SIM (Wi-Fi Direct)

Kabir's researched brief (verdict: PARTLY YES — nearby only) built as a second mode beside Online Mode; **server unchanged** (1.7.1, protocol 3, no deploy, no SQL). Entry: Home card + Login-screen link → `/offline` (unguarded route; no account). Native: new **WifiDirectPlugin.java** (WifiP2pManager discovery/connect; tapper hosts via groupOwnerIntent 15; TCP line sockets on port 47777 — owner `startServer()`, peer connects to group-owner address; routing is via the p2p interface's own subnet, so no process binding needed and mobile data can't steal it) registered in MainActivity; manifest + NEARBY_WIFI_DEVICES (neverForLocation) + ACCESS_FINE_LOCATION (maxSdk 32). Signaling: `signaling.ts` is now a transport interface — cloud WS default, **LocalTransport** (`localTransport.ts`) installs a local send fn + `injectSignal`; engines untouched. Owner's app runs shared **LocalSignalingHub** (`shared/src/offline.ts`): cloud-mirrored session registry (3 s heartbeat expiry, talk-expired, drop-sender-owned-only), 1 s sweep, hello-off/peer-hello identity exchange. ICE offline = host-only via shared `iceConfigForMode` wired into `ice.ts`. Identity local-only (`offlineProfile.ts`: name + bundled avatar + device id/pub in localStorage); friend codes = QR payloads `voxa-off:1:<base64url{id,name,pub}>` + FNV fingerprint, rendered with new dep **qrcode**; adding is paste-entry (in-app camera scanning NOT built — needs an ML Kit scanner plugin, deliberately not bolted on after the 1.7.1 classpath lesson). Pokes ride the local link. Engine handover: Offline takes over TX pool/RX engine; exit calls store's new `restartVoiceEngines()` (engineEpoch dep on the two engine effects). build-apk.sh guard extended to LocalSignalingHub in shared/dist. Tests **89/89** (11 new: hub sessions, expiry, cut-in, chaos detach/owner-leaves, QR round-trip/rejection/fingerprint, ICE rule — two first-run failures were wrong expectations in the new tests vs the cloud's deliberate forUser/dropUser semantics; fixed the tests, not the code). Review pass caught a hello-off listener-ordering race (listeners now register before startServer). Typecheck 0, lint clean, build ✓, cap sync ✓, WifiDirectPlugin + MainActivity javac-verified vs android.jar API 36 (Capacitor stubs). **Gradle still impossible in sandbox** (wrapper download SSL-blocked; ran build-apk.sh, stops at the Gradle distribution fetch) — no APK claimed; Kabir's `./build-apk.sh` + the two-phone airplane-mode checklist in UPDATE-1.8.0-INSTRUCTIONS.txt are the proof. versionCode 19 / 1.8.0 (client only).
