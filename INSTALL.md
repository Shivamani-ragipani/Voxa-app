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

If voice says the backend is not configured: the app owner must deploy the Voxa backend and either rebuild with its URL or give you the URL to paste under **Settings -> Backend URL** (no reinstall needed).

## Owner test checklist (do this once, on a real phone)
- [ ] Two phones, two accounts, friends via PIN, request accepted on both sides.
- [ ] Wi-Fi: hold to talk — the other phone plays your voice; release ends it.
- [ ] Mobile data only (Wi-Fi off): same test.
- [ ] Start a talk, lock the screen mid-talk: audio keeps flowing while the talk screen is open.
- [ ] Background honesty check: if the app is fully closed, incoming talks arrive only after push notifications are wired (FCM — see DEPLOY.md). While the app is open (foreground or recent), talks come through live.
- [ ] Deny the microphone once: the app shows a clear "Mic blocked" message; re-allow in Android Settings -> Apps -> Voxa -> Permissions.

## Troubleshooting
- **Install blocked / "App not installed"**: an older Voxa signed with a different key is present. Uninstall it first, then install. (This is why the signing key must never be regenerated.)
- **No sound on the other phone**: check their media volume, and that both phones accepted the friend request — Voxa only relays voice between accepted friends.
- **Works on Wi-Fi, not mobile data**: the backend's TURN server is what carries voice across mobile networks. Make sure the backend was deployed with TURN_URLS/TURN_SECRET set (see DEPLOY.md).
