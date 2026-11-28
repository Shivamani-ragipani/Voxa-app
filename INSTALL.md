# Building the APK (owner, one command)
> **New to all this? Follow BEGINNER-GUIDE.md — it explains every step from zero.**
1. Unzip **Voxa-Build-Kit.zip** and **Voxa-Signing-Key.zip** into the same folder (the signing zip drops `keystore.properties` + the keystore into `client/android/` — keep that zip private, never share it).
2. On a machine with JDK 17 and the Android SDK installed, run: `./build-apk.sh`
3. It produces `release/Voxa.apk` (shareable) and `release/Voxa.aab` (Play Store). Full details: DEPLOY.md.

---

# Installing Voxa (Android)

## For the friend receiving the APK
1. Open the **Voxa.apk** file from WhatsApp or Google Drive and tap it.
2. Android will say installs from this app are blocked. Tap **Settings**, turn on **Allow from this source**, go back, tap **Install**.
3. If Play Protect shows a warning ("unknown developer"), tap **Install anyway**. This is normal for apps shared directly instead of through the Play Store — Voxa is signed with the developer's own key.
4. Open Voxa. On first launch it explains and asks for two permissions — tap **Enable mic & notifications** and **Allow** both:
   - **Microphone**: needed to talk. Voxa never records or stores audio.
   - **Notifications**: needed so a friend's talk or poke can wake your phone.
5. Sign up, set your name, and save your **PIN**. Exchange PINs with your friend inside the app (Add by PIN), accept the request, then open their name and **hold the orb to talk**.

If the app says it isn't configured: the build is missing its backend settings — ask the app owner for the latest build (the address is baked in; there is no field to paste it into).

## Owner test checklist (do this once, on a real phone)
- [ ] Two phones, two accounts: add by PIN on phone 1 — phone 2 shows the request under **Requests** within a few seconds (no restart), with **Accept** / **Ignore**. Accepting puts each phone in the other's circle right away.
- [ ] Phone 1's **Requests** screen shows the sent request under **Sent by you** until it's accepted.
- [ ] Wi-Fi: open the friend's screen, hold to talk — the other phone plays your voice; release ends it. The second hold on the same screen should start instantly (the connection stays warm).
- [ ] Mobile data only (Wi-Fi off): same test. Then switch one phone from Wi-Fi to mobile data mid-visit — the talk screen should reconnect by itself.
- [ ] Start a talk, lock the screen mid-talk: audio keeps flowing while the talk screen is open.
- [ ] Background honesty check: if the app is fully closed, incoming talks arrive only after push notifications are wired (FCM — see DEPLOY.md). While the app is open (foreground or recent), talks come through live.
- [ ] Deny the microphone once: the app shows a clear "Mic blocked" message; re-allow in Android Settings -> Apps -> Voxa -> Permissions.

## Stay reachable: the two settings that matter (1.4.0)
Voice can only reach a phone that Android lets wake up. Two settings decide it:
1. **Battery — set Voxa to Unrestricted.** In the app: **Settings → Voice → "Stay reachable in the background" → Allow**. Or by hand: Android Settings → Apps → Voxa → Battery → **Unrestricted**. Without this, Doze puts Voxa to sleep when the app is closed and talks/pokes wait until you next open it.
2. **Notifications — keep them allowed** (asked on first launch). A talk to a closed app arrives as a high-priority notification ("X is talking — Open Voxa now to hear them live"); one tap puts you in the app, connected in about a second or two.

**Honest limits (Android rules, no app can bypass them):** live voice cannot play inside a fully closed/backgrounded app — the tap-to-join notification above is the fastest possible route. A phone on **silent** or **Do Not Disturb** will not play sound out loud; Voxa vibrates and warns on screen instead. While Voxa is open (any screen, or the Talk screen with the display locked), talks arrive live.

## Updating an existing install (1.3.3 and later)
- Builds are signed with the **same key** and a **higher version code**, so a new APK installs **over** the old one — no uninstall, accounts and friends are kept.
- **One database step for 1.3.3 (owner, once):** in the Supabase SQL Editor, run `supabase/v6_realtime.sql`. It switches on live updates for friend requests. Without it the app still works — requests just refresh on a ~20-second poll instead of arriving instantly.
- On the very first open after an update, give the app a few seconds: it wakes the backend and fetches voice settings in the background so later actions are fast.

## Troubleshooting
- **Install blocked / "App not installed"**: an older Voxa signed with a different key is present. Uninstall it first, then install. (This is why the signing key must never be regenerated.)
- **"PIN doesn't match anyone"**: the other person hasn't finished signing up yet (their PIN is created with their profile), or a character is off — PINs never use O, 0, I, 1 or L.
- **First action after opening feels slow, then everything is fast**: the free backend sleeps when idle. The app now wakes it in the background at open and retries slow requests on its own — wait for the "retrying" note to finish rather than tapping again.
- **No sound on the other phone**: check their media volume, and that both phones accepted the friend request — Voxa only relays voice between accepted friends.
- **Works on Wi-Fi, not mobile data**: the backend's TURN server is what carries voice across mobile networks. Make sure the backend was deployed with TURN_URLS/TURN_SECRET set (see DEPLOY.md).

## 1.5.0 — hearing talks without opening the app

- After installing 1.5.0, open Voxa once on each phone (registers pushes + channels).
- **Background/locked listening**: just use the app normally, then press Home. While Voxa is in the background you'll see a quiet "Voxa is listening" notification — that is the service that lets talks play live with the screen off. Stop it from that notification, or turn it off in Settings → Notifications.
- **Killed app**: Android does not let ANY app play live voice after being swiped away/killed. You get "X is live — Tap to listen"; one tap opens that friend's talk screen over the lock screen.
- **Xiaomi/Redmi, Oppo, Vivo phones**: also turn ON **Autostart** for Voxa (phone Settings → Apps → Voxa → Autostart) and keep Battery = Unrestricted (Settings → Voice in Voxa → "Stay reachable in the background" → Allow). Without autostart these brands kill the background service early.
- **Quiet hours**: Settings → Notifications → set a window (e.g. 22:00–07:00) to hold all pushes back at night.
- Echo test, fairly: separate rooms, or headphones on one phone — two phones in one room will always hear each other acoustically.
