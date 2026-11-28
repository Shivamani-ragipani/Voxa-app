# Voxa 1.5.1 — Regression Report & Test Results (versionCode 15)

## Step 1 — What changed 1.4 → 1.5, and what was guilty

Files changed in 1.5.0 (diffed against the 1.4.0 project zip): Orb.tsx, audioRoute.ts, db.ts, native.ts, prefs.ts, rxEngine.ts, signaling.ts, Misc.tsx, Talk.tsx, store/app.tsx, server/index.ts, server/lib/fcm.ts; new: socialPush.ts, notifPrefs.ts, ListeningService.java + manifest/plugin changes.

**Suspect-by-suspect verdict:**
- ❌ **"Buffer/pre-join logic" — INNOCENT as designed, GUILTY by interaction.** The warm TX pool and the receiver's media-adoption are 1.4 designs. What 1.5 added around them made their hidden flaw fatal (below).
- 🔴 **THE ROOT CAUSE (in shared/src/talkSession.ts + rxEngine media adoption, exposed by 1.5):** Voxa's Opus tuning sets `usedtx=0` — a muted track therefore keeps sending **silence RTP packets forever** over the warm connection. In the session machine, `packet()` refreshed **lastSignalAt as well as lastPacketAt**, so the 4-second signal expiry could *never* fire while a connection lived. And rxEngine **adopted a "media" session unconditionally** whenever packets grew for the active peer. So: one lost talk-end (or one talk-start processed while the peer connection outlived it) = a session fed eternally by silence packets → **"Vani is talking…" stuck, with no sound** (the packets are literally silence). The 1.5 **ListeningService kept the process — and that warm connection's silence stream — alive in the background**, turning an occasional 1.4 edge into a routine 1.5 symptom. Voice "unreliability" reports follow from the same poisoned state (a stuck session makes the receiver treat the peer as mid-talk; new talks collide with it).
- 🟡 **Push flow — CONTRIBUTING, not primary.** The 1.5.0 talk push carried no session ID or timestamp, so a late FCM delivery could open the Talk screen for a finished talk. A push alone never set "talking" UI (verified in code — state comes only from rxEngine), but it could *look* like it did.
- ✅ **Signaling / ICE / TURN / audio route — INNOCENT.** The 1.4→1.5 diff shows no changes to txPool negotiation, ICE config, SDP tuning, or the audio route beyond the ducking line (rxEngine stats loop) — and the relay diff is additive (notif-prefs branch, social-push endpoint). The 1.5.0 relay tests passing supports this.

## Step 2 — The fix (strict talk-state rules)
1. **Packets no longer refresh the signal clock** (shared TalkSessions.packet): signals keep a session alive; packets only feed the audio clocks.
2. **Media adoption fenced** (rxEngine): packets may support only a signal-opened session or one begun <10 s ago — never create truth alone.
3. **Server is the source of truth** (new server/src/lib/serverTalkSessions.ts): session opened on talk-start, refreshed only by talk-ping, closed on talk-end; a 1 s sweeper broadcasts **talk-expired** after 3 s without heartbeat; sender disconnect drops their sessions and notifies the peer immediately. Relayed talk messages now carry the server's `ts` stamp; relay logs include the session ID.
4. **Pushes carry `sess` + `ts`** (fcm.ts); the client ignores talk pushes older than 15 s or for sessions it has seen end (native.ts + rxEngine noteSessionEnded). A push never sets "talking".
5. **Auto-listen behind a server flag**: `GET /api/flags` → `{ autoListen: VOXA_AUTO_LISTEN === "true" }`, default OFF; the client defaults OFF and only starts the ListeningService when the flag AND the user's setting allow. Safe mode = 1.4 behaviour (notification → tap → talk screen → immediate connect).
6. **Debug panel** now shows the live talk session: ID, heartbeat age, audio-seen, next to packets/bytes and ICE state (long-press the friend's name card).
7. **Compatibility**: old apps ignore `talk-expired` and the `ts` stamp; the new app works against an old server (falls back to its local, now-fixed session rules). /health still tests the DB (since 1.4.0).

## Step 3/4 — Ran here (evidence)
- **Typecheck: 0 errors** (shared → server → client). **Lint: clean. Build: ✓ (~7 s). Cap sync ✓.**
- **Tests: 52/52 pass** (6 files), including the NEW regression suite (17 tests, server/tests/talkRegression.test.ts):
  - *The regression itself*: silence packets after a lost talk-end can no longer keep a session alive (expires at 4.5 s despite packets flowing to 30 s).
  - Normal talk, release-before-connected, heartbeat lost, late talk-end vs new session, duplicate/late ping, two simultaneous talkers, audio stall.
  - Server sessions: heartbeat expiry sweep, sender-offline drop, wrong-ID ping rejected, resume re-check.
  - Pushes: fresh = actionable; >15 s late = ignored; ended-session = ignored; duplicate = harmless; missing id/ts = ignored.
- **Two-client simulation** (relay.test.ts, real signaling server, in-memory store): talk-start/ping/end relayed with session ID intact; **NEW: sender disconnects mid-talk → receiver gets talk-expired for that session**; non-friend messages dropped; peer-offline broadcast intact. **52/52 includes this run.**
- **./build-apk.sh run in this sandbox**: all web stages pass; the Gradle stage fails at the wrapper download (SSL broken pipe) — the sandbox's proven network isolation, same as every prior version. **No APK/AAB was produced here and none is claimed.** On Kabir's laptop the same script produces signed `release/Voxa.apk` + `Voxa.aab` (versionCode 15, same keystore — build.gradle verified).

## Yours to verify on the two phones
The checklist in UPDATE-1.5.1-INSTRUCTIONS.txt — the critical three: (1) Vani idle → no banner, ever; (2) talk → hear her, banner only while talking; (3) release (or kill her app mid-talk) → state clears within ~3 s. Plus background/locked tap flow, Wi-Fi + mobile data, and the debug panel's session line.

## Only-you items
- Push to GitHub → Render redeploy (server session logic + /api/flags). Leave `VOXA_AUTO_LISTEN` unset (off) until 1.5.1 has proven stable on your phones; then set it to `true` in Render if you want background auto-play back — no rebuild needed.
- Build + install 1.5.1 via ./build-apk.sh as usual.
