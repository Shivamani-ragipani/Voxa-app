# Voxa 1.5.0 — Test Report (versionCode 14)

## What Android actually allows — the honest map (read this first)

| App state | Can live voice play with NO tap? | How Voxa 1.5.0 handles it |
|---|---|---|
| App open (any screen) | Yes | Warm pool + app-level receiver (since 1.3.4/1.4.0) |
| App in background, process alive | **Yes — with a foreground service** | NEW: Listening service keeps the process, socket and WebView alive; the receiver answers and plays on the loudspeaker with the screen off |
| Screen locked, app backgrounded (not killed) | **Yes — same as above** | Listening service + wake lock; MainActivity now also shows over the lock screen when opened from a notification |
| App swiped away / killed | **No — for any app.** Android stops the process; a WebView cannot run WebRTC without a process. Even WhatsApp rings and waits for a tap | High-priority FCM "X is live — Tap to listen"; one tap → talk screen for that friend → live in ~1–2 s |
| Force-stopped (Settings → Force stop) | No — Android blocks even FCM until the user opens the app once | Nothing any app can do; opening Voxa once restores everything |

Starting the service: Android 12–15 forbids starting a foreground service from the background, with exceptions. Voxa uses the legal route — the service is started **while the app is still in the foreground**, at the moment it is backgrounded (appStateChange), with the `mediaPlayback` type (the correct type for live-audio playback) and the Android 14 media-playback FGS permission declared. First words are not lost: the voice connection is already warm (built at sign-in), the talk session's media-proven adoption covers a missed talk-start, and the jitter buffer stays at 50 ms — no audio is ever buffered to disk or stored.

Aggressive OEM battery managers (Xiaomi/Redmi, Oppo, Vivo, Samsung sleeping apps): the in-app guide stands — Settings → Voice → "Stay reachable in the background" (battery exemption, already in the app) plus, on Xiaomi/Oppo/Vivo, enabling **Autostart** for Voxa in the phone's own settings (no API exists to open that screen reliably across brands; the battery screen is opened by the app, autostart is a manual toggle — stated plainly in INSTALL.md).

## Ran here (evidence)
- **Typecheck: 0 errors** across shared, server, client (shared built first).
- **Lint: clean.**
- **Build: ✓** client production build in ~7 s; server + shared builds ✓.
- **Capacitor sync ✓.**
- **Tests: 34/34 pass** (5 files): rules 9, talk sessions 9, API 9, relay end-to-end 3, **new: notification-preference gate 4** (per-type toggles; quiet hours in user-local time incl. overnight wrap; equal start/end = off; unknown user = send).
- **ListeningService.java compiles clean** against the real android.jar (javac, UTF-8; only stub needed was MainActivity, same package in the real build). The AudioRoutePlugin additions use the same patterns as its existing methods.
- **Gradle/APK stage: still impossible in this sandbox** (proven isolation, unchanged). Your `./build-apk.sh` runs it — it now also compiles the new service; if Gradle reports anything, send me the log.

## Time to first word — honest table
| State | 1.4.0 | 1.5.0 | Basis |
|---|---|---|---|
| App open | ~instant (warm pool) | same | measured design since 1.3.7/1.4.0 |
| Background (process alive) | push + tap + ~1–2 s | **~instant — plays by itself** (Listening service) | new capability; **your phones must confirm** |
| Locked (process alive) | push + tap + ~1–2 s | **~instant — plays by itself** | same as above |
| App killed | push + tap + ~1–2 s | push + tap + ~1–2 s (platform limit; tap now lands directly on the friend's Talk screen, incl. over the lock screen) | Android rule, not a Voxa limit |
| Cold start to interactive | not measured here | not measured here — measure on your phone: tap notification → Talk screen usable | device-only |

## Echo — before / after
- Capture constraints audited: echoCancellation, noiseSuppression, autoGainControl all ON (getUserMedia), Opus DTX off/FEC on, platform runs in MODE_IN_COMMUNICATION while receiving (native route) — the hardware AEC path.
- NEW: simultaneous-talk ducking — when both friends talk at once, incoming level dips to 0.6, dropping the speaker→mic loop gain; one-way talks untouched.
- Remaining echo is physical (same room): test in separate rooms, or headphones on one phone. Report what you hear either way.

## Yours to test on the two phones (D = device)
- D1 Background play: open Voxa on phone 2, press Home (don't swipe away), wait 1 min, talk from phone 1 → phone 2 should PLAY live with screen off, and show the quiet "Voxa is listening" notification while backgrounded.
- D2 Locked: same with phone 2 locked.
- D3 Killed: swipe Voxa away on phone 2, talk from phone 1 → "Tech is live — Tap to listen" → tap → lands on the Talk screen → if still talking, you hear them; if finished, "was talking a moment ago" + Poke back.
- D4 Notification channels: Android Settings → Apps → Voxa → Notifications shows Live talk / Pokes / Friend requests / Listening (+ legacy Pokes and talks).
- D5 One-per-friend: two pokes from the same friend update one notification, not two stacked.
- D6 Request push: with phone 2's app closed, send a friend request from a third account/phone 1 → "X wants to join your circle" arrives; tapping opens Requests. Accept with their app closed → they get "accepted your request".
- D7 Quiet hours: set 22:00–07:00 (or a window covering now) on phone 2 → poke from phone 1 → no push; Render log shows `push:"skipped" reason:"quiet_hours"`.
- D8 Echo: talk simultaneously both ways on loudspeaker → echo should be clearly less than 1.4.0; then separate rooms → clean.
- D9 Orb: level bars no longer cross the "On air"/"Locked" text; press feels like it pushes in; header reads Getting ready… / Ready / Live / Receiving / Waking them up… (offline friend) / Couldn't connect + Retry.
- D10 Settings toggles: turn Pokes off on phone 2 → server skips poke pushes (log reason `pokes_off`); per-friend mute still under Friends.
- D11 Keep-listening off: Settings → Notifications → turn "Keep listening in the background" off → backgrounded app no longer plays by itself (push route instead).
- D12 The full 1.4.0 matrix still applies (silent, low volume, mobile data, kill-mid-talk ≤4 s clear).

## Known honest limits
- Notification ACTION BUTTONS (Accept/Decline/Poke back inside the notification shade) need a fully native notification builder; Capacitor's push plugin presents FCM notifications itself and does not support custom action buttons. Tapping any Voxa notification lands on the exact screen where that action is one tap (Requests for requests, Talk for pokes/talks). Building a native notification layer is possible future work — it is not faked here.
- The friend's PHOTO as the notification's large icon has the same plugin limit: FCM notifications presented by the plugin use the app icon. The premium gains delivered are channels, copy, collapse-per-friend, deep links, and settings enforcement.
- The Listening service cannot survive force-stop or most OEM "kill" gestures that force-stop the app; battery exemption + autostart (Xiaomi etc.) are the mitigations, both guided in-app/INSTALL.
