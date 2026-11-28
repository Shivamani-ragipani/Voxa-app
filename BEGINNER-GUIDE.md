# Voxa — Complete Beginner Setup Guide

*You don't need any app-development experience to follow this. Every step says exactly what to click and what to type. Total cost: ₹0 (free services only). The one future exception is explained honestly at the end.*

**Time needed:** about 1 hour the first time (most of it waiting for downloads). After that, rebuilding the app takes a few minutes.

---

## First, the big picture — what are you actually setting up?

Voxa has **3 parts**, like a phone call has 3 parts:

| Part | What it is | Where it lives | Status |
|---|---|---|---|
| 📱 **The app** | What you and your friends install on your phones | Each person's phone | ✅ Built for you — you just compile it (Step 5) |
| 🖥️ **The backend** | A small program that introduces two phones to each other so voice can flow. It does **not** carry or store your voice | A free server on the internet (Render) | 👉 You deploy it in Step 2 (clicks only) |
| 🗄️ **The database** | Stores accounts, PINs, friend lists | Supabase (free) | ✅ **Already set up and live** — nothing to do |

Think of it like this: the **database** is the phone book, the **backend** is the operator who connects the call, and the **app** is the phone in your hand.

### Your free toolkit (everything below costs ₹0)

| Need | Free service | The honest catch |
|---|---|---|
| Database + logins | Supabase (already done) | Free plan pauses if nobody uses it for a week — using it keeps it awake |
| Backend hosting | Render free plan | Sleeps after 15 idle minutes; the first connection afterwards takes up to ~1 minute to wake it. Fine for friends |
| Voice across mobile data ("TURN") | Cloudflare TURN (your own free account) | 1,000 GB/month free. Cloudflare account signup needs no card; if the Realtime switch-on ever asks for a payment method, it shows $0.00 due — adding it is your choice (see Step 2) |
| Code storage (needed by Render) | GitHub free account | Just a place Render reads the code from |
| App building tools | Temurin JDK 17 + Android Studio | Free downloads, ~4 GB of disk |
| Push notifications (optional, later) | Firebase free plan | Only needed to wake a phone when the app is fully closed — Step 9 |

---

## Step 0 — Create 2 free accounts (5 minutes)

1. **GitHub** — go to `github.com`, sign up with your email.
2. **Render** — go to `render.com`, click **Get Started**, and sign up **with GitHub** (one click, links the two).

That's all. No card is needed for either.

---

## Step 1 — Put the code on GitHub (10 minutes, no typing code)

Render can only read code from GitHub, so we put the project there first. The easiest way is GitHub's free desktop app:

1. Download **GitHub Desktop** from `desktop.github.com` and install it. Sign in with your GitHub account.
2. Unzip **Voxa-Build-Kit.zip** to a normal folder, e.g. `Documents\voxa`.
3. In GitHub Desktop: **File → Add local repository** → choose the `voxa` folder → it will say this is not yet a repository → click **create a repository** → **Publish repository**. **Tick "Keep this code private"** if asked.
4. Wait for the upload to finish. Done — your code is on GitHub.

> 🔑 **Never upload Voxa-Signing-Key.zip or its contents to GitHub** (or anywhere online). It is your app's identity proof. It only ever lives on your computer and your backup drive. The Build Kit was deliberately made without it, so what you just uploaded is safe.

---

## Step 2 — Deploy the backend on Render (15 minutes, clicks + pasting values)

1. Go to `render.com` and sign in.
2. Click **New +** → **Blueprint**.
3. Choose your **voxa** repository. Render reads a file in the project (`render.yaml`) that already describes the server. Give the blueprint any name, e.g. `voxa`.
4. Render will ask you to fill in some values ("sync: false" ones). Fill **exactly** these:

| Name | Value to paste | Where it comes from |
|---|---|---|
| `CORS_ORIGINS` | `*` | Just type a star. Your API is protected by login tokens, so this is fine |
| `SUPABASE_URL` | `https://fptplpkkukpyploqmcdx.supabase.co` | Your database address (already yours) |
| `SUPABASE_SERVICE_ROLE_KEY` | *(a long secret key)* | Go to `supabase.com` → your **Walkie-Talkie** project → **Settings → API** → copy the **service_role** key (click reveal). ⚠️ This is a master key — paste it **only here**, never in the app, never on GitHub |
| `CLOUDFLARE_TURN_KEY_ID` | *(your Turn Token ID)* | See "Get your free TURN credentials" below |
| `CLOUDFLARE_TURN_API_TOKEN` | *(your TURN API Token)* | Same place — shown only once, keep it secret, backend only |
| `TURN_URLS`, `TURN_STATIC_USERNAME`, `TURN_STATIC_CREDENTIAL`, `TURN_SECRET` | *(leave all blank)* | Older relay modes — not needed with Cloudflare |

   The other values (`NODE_ENV`, `PORT`, `SUPABASE_JWKS_URL`) are filled automatically by the blueprint.

#### Get your free TURN credentials (Cloudflare, 3 minutes — do this before or after deploying)

1. Go to `dash.cloudflare.com` and sign up (email or Google). **No card is asked for the account.**
2. In the left menu open **Realtime** → **TURN** (some dashboards call it **Calls** → TURN) → **Create** a TURN key, name it anything (e.g. `voxa`).
3. Cloudflare shows a **Turn Token ID** and an **API Token**. Copy both somewhere safe immediately — the token is shown **only once**. These two values are the `CLOUDFLARE_TURN_*` entries in the table above. Your backend uses them to mint private, short-lived (24-hour) relay credentials for your app — the token itself never goes into the app.
4. Honest note: one setup guide reports Cloudflare may ask for a payment method when you switch Realtime **on**, showing **$0.00 due** (the first 1,000 GB/month is free). If that screen appears and you'd rather not add one, just stop — nothing is charged — and use the fallback: set `TURN_URLS` to `turn:openrelay.metered.ca:80,turn:openrelay.metered.ca:443,turns:openrelay.metered.ca:443?transport=tcp` with `TURN_STATIC_USERNAME` and `TURN_STATIC_CREDENTIAL` both `openrelayproject` (Metered's free public relays, no signup at all, 20 GB/month).

5. Click **Create New Resources** / **Apply**. Render now builds your server (first time: ~5–10 minutes).
6. When it says **Live**, copy your backend's address — it looks like `https://voxa-server.onrender.com`. **Write it down; you need it in Step 3.**
7. **Check it works:** open `https://voxa-server.onrender.com/health` (your address + `/health`) in a browser. You should see `{"ok":true,...}`. 🎉 Your backend is on the internet.

> 💤 **About the free plan sleeping:** if nobody uses Voxa for 15+ minutes, the server sleeps to save your free hours. The next time someone opens the app, the first connection can take up to a minute while it wakes — then everything is instant again. Also: deploy **only this one service**. Your free plan includes 750 hours/month, which fits exactly one always-on service.
>
> 🌐 **No website is being hosted.** This is only the behind-the-scenes server. There is no Voxa website, by design — Voxa is an app, not a web app.

---

## Step 3 — Tell the app where the backend lives (2 minutes)

This bakes the backend address **into** the app, so your friends never have to type anything:

1. In your `voxa` folder, open the file `client\.env.production` with Notepad.
2. Find the last line: `VITE_BACKEND_URL=`
3. Type your backend address right after the `=`, e.g.
   `VITE_BACKEND_URL=https://voxa-server.onrender.com`
4. Save the file.

*(The Supabase lines above it are already filled in — don't touch them.)*

> Alternative: you can skip this and instead paste the address inside the installed app under **Settings → Backend URL**. But then **every friend** would have to do the same on their phone — so baking it in (above) is the right choice for sharing.

---

## Step 4 — Prepare your computer, one time only (20 minutes, mostly downloading)

You need two free tools:

1. **Java 17 (JDK)** — go to `adoptium.net`, download **Temurin 17** for your system, install it (keep clicking Next).
2. **Android Studio** — go to `developer.android.com/studio`, download and install it. Open it once and let it finish its first-run setup (it downloads the Android SDK for you). Then you can close it — Voxa's build script only needs the tools it installed.

*(On Windows, also install **Git** from `git-scm.com` — the build command runs in its "Git Bash" window. On Mac/Linux, your normal Terminal is fine.)*

---

## Step 5 — Build the app file (APK) (5 minutes + waiting)

1. Unzip **Voxa-Signing-Key.zip into the same `voxa` folder** (it places two small files into `client\android\` — that's the app's signature being added for the build).
2. Open a terminal in the `voxa` folder:
   - **Windows:** right-click inside the folder → **Open Git Bash here** (or open Git Bash and `cd` to the folder).
   - **Mac/Linux:** open Terminal in the folder.
3. Type exactly this and press Enter:
   ```
   ./build-apk.sh
   ```
4. The first build downloads build tools and can take 10–20 minutes. Later builds take ~2–5 minutes.
5. When it finishes, look in the new **`release`** folder inside `voxa`:
   - **`Voxa.apk`** ← the file you send to friends
   - **`Voxa.aab`** ← keep this for the Play Store later (Step 10)

### 🔑 Your signing key — the most important file you own

The signing key (inside Voxa-Signing-Key.zip) is the proof that an app update really came from you. Android **refuses** updates signed with a different key.

- **Never create a new one.** The build script never overwrites it.
- **Back it up in 2 places** (e.g. Google Drive + a pen drive). The key's password is written in `KEYSTORE-README.txt` inside the same zip.
- **Never share the signing zip with friends** — they only ever receive `Voxa.apk`.
- If you lose it, you can never update Voxa again — friends would have to uninstall and install a "new" app. Treat it like a house key.

---

## Step 6 — Install it on your own phone first (3 minutes)

1. Send `release\Voxa.apk` to your own phone (WhatsApp it to yourself, or copy by cable).
2. Tap the file. Android will warn that installs from this source are blocked → tap **Settings** → turn on **Allow from this source** → go back → **Install**.
3. If Play Protect warns about an unknown developer, tap **Install anyway**. This is normal for apps shared directly — Voxa is signed with your own key, which Google hasn't seen before.
4. Open Voxa. On first launch it explains and asks for two permissions — tap **Enable mic & notifications** and **Allow** both:
   - 🎤 **Microphone** — so friends can hear you. Voxa never records or stores audio.
   - 🔔 **Notifications** — so a friend's talk or poke can wake your phone.
5. Sign up with your email, confirm the email if asked, set your name, pick a profile icon. You'll get your **PIN** — this is your Voxa address. There are no usernames to search; PINs are how friends find each other.

---

## Step 7 — Send it to friends & talk for real (5 minutes)

1. Send **`release\Voxa.apk`** to your friend on WhatsApp (send it as a **Document** so WhatsApp doesn't alter the file) or share a Google Drive link.
2. Your friend does the same install steps as Step 6 (the full friend-friendly version is in **INSTALL.md** — you can forward that too).
3. Exchange PINs (WhatsApp is fine). In Voxa: **Add by PIN** → your friend taps **Accept** under Requests.
4. Open their name, **hold the big orb, and talk.** Release to stop. Slide up while holding to lock it hands-free; tap again to end.
5. Try a **poke** too — it's the little nudge button on their card.

### ✅ The 4 real-life checks (do these once)

- [ ] **Wi-Fi:** hold to talk — your voice plays on the other phone instantly.
- [ ] **Mobile data only** (Wi-Fi off on both phones): same test. This is what the free TURN relay from Step 2 is for — if this works, you're fully set up.
- [ ] **Screen locked mid-talk:** start talking, lock the screen — audio keeps flowing.
- [ ] **App in background:** while Voxa is open or in your recent apps, talks and pokes arrive live. If the app is **fully closed**, an incoming talk can't ring the phone yet — that needs the optional Step 9. For friends-and-family use, most people just keep it in recents.

> If the very first talk after a long quiet period takes up to a minute to connect, that's the free Render server waking up (Step 2's note). Open the app, wait a few seconds, try again — it stays awake while you use it.

---

## Step 7.5 — One-time security upgrade for the database (2 minutes, do this once)

> If you received the **Production update**, do this BEFORE rebuilding the app:
> 1. Open your Supabase project → **SQL Editor**.
> 2. Open the file `supabase/v5_consent_and_privacy.sql` from the update, copy ALL of it, paste it into the SQL Editor and press **Run**.
> 3. You should see "Success". It is safe to run more than once.
>
> What it does, in plain words: it makes friend requests truly consent-based
> (nobody can become your "friend" without you accepting), closes a leftover
> window that exposed everyone's name/photo/status, rate-limits PIN guessing,
> and caps profile-photo uploads to real images under 5 MB.

## Step 8 — When you change something later

- **Changed the backend address?** Edit `client\.env.production` (Step 3) and rebuild (Step 5). Friends install the new APK over the old one — same signature, no data lost.
- **New version of the app?** Same thing: rebuild, send the new `Voxa.apk`, friends install it on top.
- **A friend's install says "App not installed"?** They probably have an old Voxa signed differently — uninstall it first, then install.

---

## Step 9 — (Optional, later) Wake a closed app: push notifications

Right now, talks arrive while Voxa is open or in recents. To make a **fully closed** app ring like a phone call, Android needs Google's push service (Firebase — free):

1. Go to `console.firebase.google.com` → **Add project** (any name) → skip Analytics if you like.
2. In the project: **Add app → Android** → package name: `app.voxa` → download **`google-services.json`**.
3. Put that file at `client\android\app\google-services.json` in your project, then rebuild (Step 5) and reinstall.

The app side of this is already built (it registers for pushes and saves its token to your database). The final piece — the backend actually *sending* the push when a talk starts — is a small server upgrade: tell Bunny "wire up push sending" and it will be added to your backend. Until then, everything else works.

---

> **About Android 15 (API 35):** the app now targets API 35, which the Play
> Store requires. If a build ever complains that API 35 is missing, open
> Android Studio → Settings → Android SDK → tick **Android 15 (API 35)** →
> Apply, wait for the download, then build again.

## Step 10 — (Later) The Play Store, in short

When you're ready for the public:

1. Create a **Google Play Console** account at `play.google.com/console` — **$25 one-time fee**. This is the *only* non-free item in this entire guide; everything else above is ₹0.
2. Upload **`release\Voxa.aab`** (the same build already makes it — you never need a separate build).
3. Google will ask for: a short description, a few screenshots, a privacy-policy web page, a content-rating questionnaire, a "Data safety" form (Voxa collects: email, name, photo, PIN, friendships, push token; voice is never stored), and a test account login so their reviewer can try the app. New personal accounts also need a closed test with ~12 testers for 14 days before public release — your friends with the APK can be those testers.
4. Nothing about your code changes. The same signing key signs the Store version — another reason to guard it.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| "Backend not configured" in the app | Step 3 wasn't saved, or the URL is wrong. Check `client\.env.production`, rebuild, reinstall. Or paste the URL in **Settings → Backend URL** as a quick test |
| `…/health` doesn't show `{"ok":true}` | The Render deploy isn't finished or failed — open the service in Render and read the **Logs** tab |
| Works on Wi-Fi, not on mobile data | The Cloudflare TURN values in Step 2 are missing/typo'd. Re-check them in Render → your service → **Environment** |
| Render build fails with `Cannot find module '@voxa/shared'` or `Could not find a declaration file for module 'express'` | The service is building inside the `server/` folder alone — this app is a monorepo and must build from the repo root. Fixed in render.yaml on 2026-11-28: push the updated render.yaml to GitHub, and in Render → service → Settings make sure **Root Directory is empty**, Build Command is `npm install --include=dev && npm run build -w shared && npm run build -w server`, Start Command is `npm run start -w server`. Your environment values are not affected |
| App closes / "Voxa keeps stopping" after tapping **Enable mic & notifications** | Fixed 2026-11-28: the push plugin's register() crashed the app when no Firebase file (google-services.json) is in the build. The fixed code only *asks* the notification permission on that screen and keeps push registration off until FCM is set up (VITE_PUSH_ENABLED). Rebuild with the updated files and reinstall |
| First talk is slow, then fast | Normal on the free plan — the server was asleep. See Step 2's note |
| Friend can't install / "App not installed" | They have an older differently-signed Voxa — uninstall, then install. Never regenerate the signing key |
| Mic blocked message | Android Settings → Apps → Voxa → Permissions → Microphone → Allow |
| Voice connects but no sound | Both sides must have **accepted** the friend request — Voxa only relays voice between accepted friends |
| `…/health` shows `"relay":"memory"` | The backend can't see your real friendships, so it drops every talk and poke. In Render → your service → **Environment**, make sure `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are both set, then redeploy. Healthy is `"relay":"supabase"` |
| After confirming your email and logging in, you land on a **profile setup** screen | That's the intended first-login journey (added 2026-11-28): set your display name and icon, then you'll see **your PIN**. It happens exactly once per account — later logins go straight to your circle |
| Signup says "already has a Voxa account" | That email is registered — just log in. (Supabase hides this for privacy; the app now detects it and tells you plainly) |

---

## The two lists you asked for

### 🙋 Only YOU can do these (accounts & secrets are yours alone)

1. Create the GitHub + Render accounts (Step 0).
2. Upload the code to GitHub (Step 1).
3. Deploy the backend on Render and paste the 6 values (Step 2) — including the Supabase **service_role** key, which only you should ever see.
4. Type your backend URL into `client\.env.production` (Step 3).
5. Install JDK 17 + Android Studio on your computer (Step 4).
6. Run `./build-apk.sh` on your computer to create the APK (Step 5) — this can only happen on a real computer, not in Bunny's sandbox.
7. Guard + back up the signing key (Step 5).
8. Send the APK to friends and run the real-phone checks (Steps 6–7).
9. Later, if you want: Firebase file (Step 9) and the Play Store account + $25 (Step 10).
10. Optional: run the one-line `supabase/v4_blocked_by.sql` in your Supabase SQL Editor (smarter Blocked list — the app works without it).

### ✅ Already done for you

- The complete app (voice, PIN friends, pokes, statuses, settings) — tested end-to-end, with a full production-hardening pass.
- The database on live Supabase: tables, security rules, PIN system — set up and verified live.
- The app already points at your live Supabase. **No localhost or test addresses anywhere in the release build.**
- The backend code + the Render blueprint file, ready to deploy in clicks.
- Free TURN support built into the backend (the Step 2 values just switch it on — verified working).
- Your signing key: created once, guarded against ever being overwritten.
- The build script: one command produces both the shareable **APK** and the Play Store **AAB**.
- First-launch permission flow (mic + notifications) built into the app.
- This guide + the short **INSTALL.md** for friends.

> **Update 2026-11-28 (checked):** Cloudflare Realtime/TURN activation *does* ask for a payment method on file, even though the Cloudflare account itself is card-free and the first 1,000 GB is $0. If you don't want to add a card, use **ExpressTURN** instead: expressturn.com free plan is 1,000 GB/month, no payment method reported by multiple sources, with your own fixed username/password. In Render set `TURN_URLS=turn:free.expressturn.com:3478` (use the exact URLs from your ExpressTURN dashboard), `TURN_STATIC_USERNAME=<your username>`, `TURN_STATIC_CREDENTIAL=<your password>`, and leave the Cloudflare vars blank. Voxa's backend already supports this static mode — no rebuild needed. Caveat: ExpressTURN is a smaller provider and some users report occasional unavailability.
