# Voxa — My Project, Explained in Simple Words

*This file explains the whole Voxa project in plain English. Everything here comes from the real code in this project. Where something is a limit, it says so honestly.*

---

## 1. What the app is

Voxa is a **voice-only walkie-talkie app** for Android.

You hold a big round button (the "orb") and talk. Your friend hears you live, on their phone, the moment you speak. You let go, and it stops. Like a real walkie-talkie.

There is **no text chat. No video. No recording.** Your voice is never saved anywhere. When you let go of the button, the sound is gone forever — like a phone call, not like a voice note.

You add friends with a short secret code called a **PIN** (for example `K7QX2M9P`). Only people you accept as friends can talk to you. Strangers cannot reach you.

The app has:

- Sign up and login with email and password
- Your own name, photo, and PIN
- Add friends by PIN, accept or ignore requests
- Hold-to-talk live voice, with a slide-to-lock option for long talks
- Pokes — a fun "hey, I'm here" nudge you can send a friend
- Status: Around, Silent, or Do Not Disturb
- Mute or block any friend
- Online / offline — you can see if a friend's phone is really connected right now
- Settings, change password, delete account

**One honest note:** the screens of the app are a website inside an Android wrapper (explained in section 6). The voice part uses the same technology as Google Meet and WhatsApp calls.

---

## 2. The tech stack

"Tech stack" means: all the tools and services the app is built from. Like a house is built from bricks, wood, and pipes — the app is built from these parts.

For each part: what it is, what it does in Voxa, why it was chosen, and the exact version in this project.

### The app screens (what you see and touch)

| Tool | What it is | What it does in Voxa | Why chosen | Version |
|---|---|---|---|---|
| **TypeScript** | A programming language. It is JavaScript with safety checks — it catches spelling-type mistakes in code before the app runs. | All app code, server code, and shared code is written in it. | It catches bugs early. One real bug (a missing export) was caught by TypeScript before the app shipped. | 5.5.4 |
| **React** | A tool for building screens out of small pieces, like Lego blocks. Each block is one part of the screen. | Every screen: Home, Talk, Requests, Settings, Login. | The most popular screen-building tool in the world. Fast, well known, easy to hire for. | 18.3.1 |
| **Vite** | A builder. It takes the code and packs it into the small, fast files the phone loads. Like a printing press for the app. | Builds the web app in about 7 seconds. | Much faster than older builders. | 5.3.4 |
| **Tailwind CSS** | A styling tool. It gives ready-made small instructions for colors, spacing, and shapes. | Voxa's purple look — the glass cards, the dark background, the round shapes. | Fast to write, keeps the design the same everywhere. | 3.4.6 |
| **Framer Motion** | An animation tool. | The smooth screen changes, the poke banner wiggle, the sliding bottom bar. | Smooth motion without heavy code. | 11.3.0 |
| **React Router** | A tool that changes screens when you tap, like pages in a book. | Moving between Home, Talk, Requests, Settings. | The standard tool for this job. | 6.24.0 |
| **React Hook Form + Zod** | Form helpers. They check what you type (for example, "is this a real email?") before sending it. | The sign-up and login forms. | Fewer mistakes, clear error messages. | 7.52.0 / 3.23.8 |

### How it becomes an Android app

| Tool | What it is | What it does in Voxa | Why chosen | Version |
|---|---|---|---|---|
| **Capacitor** | A bridge. It wraps a web app inside a real Android app, and lets the web code use phone powers — microphone, notifications, battery settings. Like putting a letter inside an envelope so the post office will carry it. | Turns the Voxa website into the Android app. Gives access to push notifications and the mic permission. | One codebase works as a website AND an Android app. No need to write the app twice. | core 6.1.0, android 6.2.4, CLI 6.1.0 |
| **Gradle** | The Android factory machine. It takes the wrapped app and builds the final installable file. | Builds `Voxa.apk` and `Voxa.aab`. | It is the official Android build tool. There is no other real choice. | 8.2.1 |
| **JDK 17** | Java Development Kit — the tools needed to run Gradle and build Android apps. Java is the language Android's build tools are written in. | Runs on the computer that builds the APK. | Required by Gradle and Android. | 17 |
| **AudioRoute plugin** (own code) | A small piece of Java code written for Voxa, inside the Android app. | Makes incoming voice play on the **loudspeaker at full volume**, asks Android for the battery exemption. A website cannot do these things — only native phone code can. | The browser alone cannot control the speaker or volume. This tiny native piece fills that one gap. | own code |

### The backend server (the part that runs on the internet, 24 hours)

| Tool | What it is | What it does in Voxa | Why chosen | Version |
|---|---|---|---|---|
| **Node.js** | A program that runs TypeScript/JavaScript outside a browser — on a server. | Runs Voxa's server. | Same language as the app. One language for the whole project. | 20 (on Render) |
| **Express** | A small, simple server framework — the waiter that takes requests and answers them. | The server's web addresses, like `/health` and `/api/turn-credentials`. | Simple, famous, reliable. | 4.19.2 |
| **ws** | A WebSocket library. A WebSocket is a phone line that stays open between two computers, so messages pass instantly both ways — not like email, where you must ask "anything new?" again and again. | The **signaling** line between phones (section 4 explains this slowly). Every talk setup message travels on it. | Tiny, fast, standard. | 8.17.1 |
| **jsonwebtoken** | A tool for checking secret ID badges (tokens) and for signing into Firebase. | Checks that a user connecting to the server is really who they say they are. Also signs the server into Firebase to send pushes. | Standard tool, avoids a heavy extra library. | 9.0.2 |
| **pino** | A logging tool — it writes the server's diary. | Every relay decision is written down ("message delivered", "message dropped, reason"). This diary is how the big voice bug was found and proven fixed. | Fast and structured — easy to search. | 9.3.2 |
| **helmet, cors, express-rate-limit** | Three small guards. | Helmet adds safety headers. CORS controls which websites may talk to the server. Rate-limit stops one user from flooding the server (max 200 messages per 10 seconds per person). | Cheap, standard protection. | 7.1.0 / 2.8.5 / 7.4.0 |
| **Vitest** | A testing tool. It runs small automatic checks on the code. | 30 automatic tests check the rules, the talk sessions, and the relay. | Fast, works well with this stack. | 2.0.5 |

### Database, login, and photo storage

| Service | What it is | What it does in Voxa | Why chosen | Cost |
|---|---|---|---|---|
| **Supabase** | A ready-made backend service. Think of it as renting a building that already has a database, a login system, and a photo shelf inside. | Stores user profiles, PINs, friendships, push tokens, pokes. Handles sign-up and login. Stores profile photos in its "avatars" bucket (a bucket is just a folder for files). | Building all of that from zero takes months. Supabase gives it in a day, and the free plan is generous. | **Free** at Voxa's size |
| **PostgreSQL** | The database inside Supabase. A very smart spreadsheet with rules — each table is a sheet, each row is one record. | The actual tables: `profiles`, `friendships`, `push_tokens`, `pokes`. | The world's most trusted open-source database. | Free (inside Supabase) |
| **Row Level Security (RLS)** | Rules inside the database itself that say who may see or change each row. Like a bank rule: "you can only see YOUR account" — enforced by the bank, not by the teller's memory. | Stops users from seeing other people's email or PIN, and stops anyone from forcing a friendship. | Even if the app code had a bug, the database itself still protects the data. | Free |

### Voice and notifications

| Tool | What it is | What it does in Voxa | Why chosen | Cost |
|---|---|---|---|---|
| **WebRTC** | A technology built into every modern browser and Android WebView. It sends live voice directly between two devices. Same technology inside Google Meet and WhatsApp calls. | Carries the actual voice, phone to phone. | It is free, built-in, fast, and encrypted. Writing live voice from zero would take years. | **Free** |
| **Opus** | A sound compressor inside WebRTC. It squeezes your voice to about 1/10 the size, like zipping a file, tuned specially for human speech. | Makes Voxa's voice small (32 kbps) and clear. | The best voice codec in the world, and it is free and built into WebRTC. | Free |
| **ExpressTURN** | A relay service (explained slowly in section 4). When two phones cannot reach each other directly, voice takes a detour through this relay. Like sending a letter via the post office when you cannot hand it over yourself. | The TURN relay for hard network cases, mostly mobile data. | Free plan gives 1,000 GB/month with no card needed. Voxa uses about 45 MB per hour of talking, worst case — the free amount is effectively endless for this app. | **Free** (1,000 GB/month) |
| **Firebase Cloud Messaging (FCM)** | Google's push notification service. | Wakes a sleeping phone: "Tech is talking — open Voxa." Also delivers poke notifications when the app is closed. | It is the only real way to wake an Android app, and it is free. | **Free** |
| **Render** | A hosting service — a rented computer on the internet that runs Voxa's server day and night. | Runs the signaling server. | Simple to deploy from GitHub, free plan exists. **Honest limit:** the free server sleeps after ~15 minutes with no use, and takes up to a minute to wake. The app works around this by warming it up in the background. | **Free** (with the sleep limit) |
| **GitHub** | A storage and history service for code. Like Google Drive for programmers, with a full history of every change. | Holds the Voxa code. Every push to GitHub makes Render rebuild the server automatically. | Free, standard, and the deploy connection to Render is one click. | **Free** |

**What could cost money one day:** the Play Store developer account ($25, one time, only if Voxa goes on the Play Store). Render's paid plan (only if the sleeping free server becomes a problem — about $7/month). Everything else above is free at Voxa's current size.

---

## 3. The project structure

The project is a **monorepo** — one big folder that holds three smaller projects that work together. Like one house with three rooms.

```
Voxa/
├── client/          The app screens (the part you see and touch)
│   ├── src/         All the screen code
│   │   ├── pages/       Full screens: Home, Talk, Requests, Settings, Login
│   │   ├── components/  Reusable pieces: the Orb, the bottom bar, the debug panel
│   │   ├── lib/         The engine room: voice, connections, storage helpers
│   │   ├── hooks/       Small reusable logic pieces for screens
│   │   └── store/       The app's memory — who is logged in, the friend list
│   ├── android/     The Android wrapper (Capacitor + Gradle live here)
│   └── public/      Static files, including the 9 avatar pictures
├── server/          The backend that runs on Render
│   ├── src/         Server code: the signaling relay, push sender, API
│   └── tests/       30 automatic tests
├── shared/          Code used by BOTH the app and the server
│   └── src/         Rules (who may talk to whom), the PIN maker, talk sessions
└── supabase/        The database setup files (SQL — instructions for the database)
```

Why a `shared` folder? The app and the server must agree on the rules — for example, "only accepted friends may talk." If the rule is written twice in two places, the two copies can disagree one day. So the rules live **once**, in `shared`, and both sides use that same copy.

### The 10 most important files

| # | File | What it does, in plain words |
|---|---|---|
| 1 | `client/src/lib/txPool.ts` | The **warm connection keeper**. From the moment you sign in, it builds and keeps a ready voice connection to every online friend, so pressing the orb is instant. It owns the microphone: one mic stream, with a separate on/off switch (a "cloned track") for each friend, so your voice can never leak to the wrong person. |
| 2 | `client/src/lib/rxEngine.ts` | The **listening engine**. It runs all the time while you are signed in. When a friend starts talking to you — on any screen — it answers, plays their voice on the loudspeaker, and controls the "Receiving" label. |
| 3 | `shared/src/talkSession.ts` | The **"who is talking" referee**. A small, heavily tested rule-book that decides if a talk is really alive (heartbeats + real sound arriving) or dead (clears the "Receiving" label within ~4 seconds, always). Both the idea and the tests live here. |
| 4 | `server/src/index.ts` | The **signaling relay**. The heart of the server. It checks "are these two really friends?" before passing any voice-setup message, passes the messages, tells friends when someone disconnects, and sends a wake-up push when a talk targets a phone whose app is closed. |
| 5 | `client/src/store/app.tsx` | The **app's memory and conductor**. Who is logged in, the friend list, incoming pokes, who is talking now. It starts the listening engine and the connection keeper when you sign in, and keeps your "last seen" time fresh so friends see you as online. |
| 6 | `client/src/pages/Talk.tsx` | The **talk screen** — the orb, the friend's name, the status line ("Connecting… / Live / Receiving"), the debug panel trigger. |
| 7 | `client/src/components/Orb.tsx` | The **orb itself** — the round hold-to-talk button with the moving sound bars around it. It reacts to your finger and to your voice level. |
| 8 | `server/src/lib/fcm.ts` | The **push sender**. Signs into Firebase with the service-account key and sends poke and talk wake-up notifications to phones whose app is closed. |
| 9 | `client/src/lib/db.ts` | The **database talker** for the app. All reads and writes to Supabase go through here — profiles, friend requests, PIN lookup, presence ("last seen"). |
| 10 | `build-apk.sh` | The **one-command APK builder**. Builds shared → server → client in the right order, syncs Capacitor, and runs Gradle to produce the signed `release/Voxa.apk` and `release/Voxa.aab`. |

Other files worth knowing: `client/src/lib/signaling.ts` (the phone line to the server), `client/src/lib/ice.ts` (where the app gets the STUN/TURN addresses), `client/src/lib/diag.ts` + `components/DebugPanel.tsx` (the hidden measuring tools), and the `supabase/*.sql` files (the database setup).

---

## 4. How the voice works — slowly and simply

This is the heart of Voxa. Take it step by step.

### First, four ideas you need

**WebRTC** is a live-voice engine built into every Android phone's WebView (the part that shows web pages inside apps) and every browser. Think of it as a **telephone system already installed in every phone, for free**. Voxa does not build phone calls from zero — it uses this built-in system, the same one inside Google Meet.

**Signaling** means the *setup messages* before a call: "I want to talk to you", "OK, here is my answer", "my phone can be reached at this address." Think of two people exchanging phone numbers and saying "call me now" *before* the actual call. WebRTC deliberately does **not** include this part — every app must carry these setup messages itself. Voxa's server is the messenger who carries them.

**STUN** is a tiny free service that answers one question: *"What does my phone look like from the internet?"* Your phone at home has a private address (like a room number inside a hotel). The internet sees only the hotel's street address. STUN tells your phone its public address, so it can tell the other phone where to send voice. STUN is like asking a stranger, "What does my name tag say?"

**TURN** is a **relay** — a middleman who passes the voice along. Sometimes two phones simply cannot reach each other directly. Mobile networks are the usual problem: they hide phones behind strict walls (called symmetric NAT / CGNAT — think of a hotel that will not let visitors reach your room at all). Then the voice takes a detour: your phone sends it to the TURN server, and the TURN server forwards it to your friend. It adds a small hop, but the call works. Voxa uses **ExpressTURN** for this (free plan, 1,000 GB a month). Voice only uses TURN when the direct road is blocked — on the same home Wi-Fi, voice normally goes straight from phone to phone and TURN is never touched.

### The secret that makes Voxa fast: the connection is ready BEFORE you press

In older versions, pressing the orb started building a connection — like dialing and waiting for the other phone to pick up, every single time. That was slow.

Now, the moment you sign in, Voxa quietly builds a **ready connection to every online friend** and keeps it warm (this is `txPool.ts`, file #1 above). Your microphone is opened once, and each friend gets their own **copy of the mic track with its own mute switch** — all switches off. Pressing the orb does just two things: **flip that friend's switch on, and send a tiny "talk-start" message.** The road is already built. Only your voice starts moving.

It is the difference between building a bridge every time you want to cross the river — and keeping the bridge standing, with a gate you open and close.

### The full journey of one talk, step by step

```
YOU press and hold the orb
        │
        ├─ 1. Your friend's mic switch flips ON (their copy of your mic)
        ├─ 2. A "talk-start" message (with a session ID) rides the open
        │     signaling line to the server — a few milliseconds
        │
SERVER checks: are they accepted friends? Is the friend not on
Do Not Disturb? Has the friend not muted you?
        │   (the answer is usually already in the server's 30-second
        │    memory, so this check is nearly instant)
        ├─ 3. Server passes "talk-start" to your friend's phone
        │
FRIEND'S PHONE (the listening engine, rxEngine.ts)
        ├─ 4. Shows "Receiving — you are talking"
        ├─ 5. Turns the loudspeaker route ON, volume up (see below)
        └─ 6. Your voice packets arrive and play — almost at once,
              because the voice road was built when you both signed in

WHILE YOU TALK
        ├─ Your phone sends a tiny "talk-ping" heartbeat every 2 seconds
        ├─ Your voice travels as small Opus packets, ~50 per second
        └─ The friend's phone watches: heartbeats coming? Sound arriving?

YOU let go
        ├─ 7. Your friend's mic switch flips OFF
        ├─ 8. A "talk-end" message goes to the friend's phone
        └─ 9. "Receiving" clears, volume goes back to what it was
```

### The timeline, with real numbers

| Moment | Typical time |
|---|---|
| Finger touches the orb → mic switch on + talk-start sent | Under one screen frame — effectively instant |
| Talk-start crosses the server | A few milliseconds (the friendship check is cached for 30 seconds) |
| Friend's phone shows "Receiving" | As fast as the network carries one small message — usually well under 300 ms total from your press |
| Your first words reach their speaker | The connection already exists, so there is no dialing wait — voice starts flowing with the press |
| Sound delay inside the call (mouth to ear) | Opus + a small 50 ms safety buffer (the "jitter buffer" — a tiny waiting room that smooths out uneven packet arrivals) + network time. On good Wi-Fi it feels like a normal phone call |
| You release → their "Receiving" clears | Instantly, when talk-end arrives |
| If talk-end is ever lost (app killed, network drop) | The heartbeats stop, and "Receiving" clears by itself within about **4 seconds** — it can never get stuck |

### What a talk session is

A **talk session** is one single press-and-talk, given its own ID number — like a ticket number for one conversation turn. The talk-start message carries the ID, every heartbeat carries it, and talk-end carries it. This matters because messages can arrive late or twice. If an old talk-end arrives during a *new* talk, the IDs don't match, so the new talk is not killed by mistake. The referee for all of this is the small tested rule-book in `shared/src/talkSession.ts`.

### How "Receiving" is shown — and why it can never lie for long

The receiving phone shows "Receiving" only while **two proofs** keep arriving:

1. **Heartbeats** — the talk-ping every 2 seconds from the sender.
2. **Real sound** — the actual voice packets, counted by the phone.

It clears when **any** of these happens: talk-end arrives · the sender's app disconnects (the server immediately tells friends "peer went offline") · no heartbeat for 4 seconds · no sound at all within 5 seconds of the start · sound stops flowing for 3 seconds · you bring the app back to the front (it re-checks the state at that moment). This whole list exists because of a real bug Voxa had: once, "Receiving" was cleared *only* by talk-end, and when that one message got lost, the label stayed on screen forever with nobody talking. The session system was built to make that impossible.

### Waking a sleeping or closed phone

Honest answer first: **Android does not allow a closed app to play live voice by itself.** No app can do that — the phone's system keeps full control. So Voxa does the fastest thing Android allows:

1. You press the orb. The server sees your friend has **no live connection** (their app is closed or asleep).
2. The server sends a **high-priority Firebase push**: *"Tech is talking — Open Voxa now to hear them live."* (At most one such push per pair every 30 seconds, so nobody gets spammed.)
3. Your friend taps it. Voxa opens, the engines start, and the connection is ready in about **1–2 seconds**.

Two settings decide how well this works, and the app asks for both:

- **Notifications allowed** — without them, the wake-up message cannot be shown.
- **Battery set to "Unrestricted"** for Voxa (Settings → Voice → "Stay reachable in the background" → Allow). Android's battery saver (called Doze) puts unused apps to sleep, which delays everything. This setting tells Android: leave Voxa awake.

**More honest limits:** if the phone is on **silent** or **Do Not Disturb**, Android will not let any app make loud sound — Voxa vibrates and shows a warning instead. If the app is *open* (any screen, or the talk screen with the display locked), talks arrive live with no push needed.

### How the sound comes out loud

A web page cannot control the phone's speaker or volume. So Voxa has that one small piece of real Android code (the **AudioRoute plugin**, written in Java). While a friend talks, it: switches the phone to voice-call audio mode, takes "audio focus" (politely asking other apps to be quiet), routes sound to the **loudspeaker** (unless you have a headset connected), and — with the "Always play loud" setting, which is on by default — raises the volume to full. When the talk ends, it **puts your original volume back**. It cannot override silent mode — Android forbids it — so on silent it vibrates instead and the screen warns you honestly.

### Why nothing is recorded

By design, there is simply **no code that saves audio**. The microphone stream goes into the WebRTC connection and out to your friend — like water through a pipe, it is never bottled. The app has no record button, no audio files, no transcripts, and the database has no table for audio. Letting go of the orb mutes your mic track instantly. (The one thing the app *does* store about talks is nothing at all — not even "a talk happened." Pokes are stored as small records; talks are not.)

---

## 5. How the other features work

**Sign-up and login.** Supabase Auth handles this — Voxa never touches or stores your raw password. You type email + password + display name; Supabase checks them and gives the app a **token** (a temporary ID badge). The app shows that badge to the server on every connection; the server checks it with Supabase before trusting it. Passwords are stored by Supabase as one-way scrambled hashes — even Voxa's owner cannot read them.

**Your profile and PIN.** When your profile is created, the app makes your PIN: 8 characters from a safe alphabet (`ABCDEFGHJKMNPQRSTUVWXYZ23456789` — the confusing letters O, 0, I, 1, L are left out so nobody misreads them), picked by a secure random generator, and checked to be unique. Your profile row (name, photo, PIN, status, last-seen time) lives in the `profiles` table.

**Adding friends.** You type a friend's PIN. The app asks the database through a special safe function (`find_profile_by_pin`): it returns only the person's **name and photo** — never their email — and it is rate-limited (20 lookups per minute) so nobody can guess PINs by trying thousands. Then the app creates a **friend request** row. Guessing is also impractical: the PIN space is about 32⁸ ≈ a trillion combinations.

**Requests and accept.** The other phone sees the request under **Requests** (live, if the realtime setup is on; otherwise within ~20 seconds by polling — the app checks again and again on a timer). Accept makes the friendship `accepted` in the database. From that moment, the server will relay voice between you two. Ignore deletes the request. The database itself enforces the rules (the v5 security rules): a request must start as *pending*, only the person who **received** it can accept it, and nobody can change the other person's mute flag. These rules live in the database (RLS + a guard trigger), not just in the app — so even a hacked app cannot break them.

**Pokes.** A poke is a tiny message ("hey", "yo", "psst", "knock knock", and two more) sent over the signaling line. The server checks you are friends and the friend is not on Do Not Disturb. If their app is open, they see a fun banner with a **Poke back** button. If their app is closed, the server sends a Firebase push with the poke's words. Pokes are also saved as small rows in the `pokes` table.

**Online status — two different things.** (1) Your **chosen status**: Around, Silent, or Do Not Disturb. You pick it; friends see it; Do Not Disturb makes the server drop talks and pokes to you. (2) **Real presence**: while the app is open, it updates your `last_seen` time every 30 seconds. If a friend's last-seen is fresher than 75 seconds, they show as truly online; otherwise the app honestly shows **Offline**. Before this was built, the app showed "Online" for people whose phones were off — that is fixed.

**Blocking and muting.** Muting is per-friend and one-way: your mute flag on the friendship row stops *their* voice to *you* (the server checks it on every talk). Blocking sets the friendship to `blocked`; the server then drops everything between you two, both ways.

**Profile photos.** Two kinds: (1) the 9 built-in cartoon avatars — the app stores only a tiny label like `avatar:3`, never the picture itself; (2) your own photo, uploaded to Supabase Storage's `avatars` folder. Database rules only allow photo links that are a built-in avatar or a file in your own storage folder — a stranger cannot point your profile at a random internet image (this was tested by attack; it is blocked).

**Deleting your account.** A database function (`delete_my_account`) removes your profile, friendships, and tokens, and your login is deleted. It is a hard delete, not a "hide."

**Privacy summary.** Friends see only: name, photo, chosen status, online/offline. Never: email, PIN (you share it yourself, on purpose, when you want a friend to add you). Voice is encrypted by WebRTC itself (it uses DTLS-SRTP — the voice is scrambled on the way, as standard in WebRTC; only the two phones can unscramble it). The server that relays setup messages **cannot hear the voice** — setup messages contain no sound, and the sound itself travels phone-to-phone (or via the TURN relay, still encrypted — the relay passes sealed envelopes it cannot open).

---

## 6. How the Android app (APK) was made

### From website to Android app

Voxa's screens are built as a website (React + TypeScript). **Capacitor** wraps that website in a real Android app: the website runs inside the app's built-in browser view (called a WebView), and Capacitor adds bridges to real phone powers — microphone permission, push notifications, and Voxa's own AudioRoute plugin. The app's ID on the phone is `app.voxa`.

### The words, in plain English

- **Gradle** — the factory machine that builds Android apps. It takes the wrapped website + Android parts and produces the final files. Voxa uses Gradle 8.2.1. You never operate it by hand; the build script runs it.
- **APK** — the installable app file. This is the one you share with friends (WhatsApp, Drive) and tap to install. Voxa's is `release/Voxa.apk`.
- **AAB** — Android App Bundle. The version you upload to the **Play Store**; Google then makes the right APK for each phone model. Voxa's is `release/Voxa.aab`. Same app, different envelope.
- **Signing key** — a private digital stamp (a file called a keystore). Every APK must be stamped with it. Android's rule: *an update is only accepted if it carries the same stamp as the installed app.* **If this key is lost, you can never update the app again** — you would have to publish a brand-new app and every user would have to reinstall. Voxa's key was created once, lives in a private folder and a private backup zip, and is never inside the code or the GitHub repo.
- **Version code** — a simple counting number that must go **up** with every release (Voxa 1.4.0 is version code **13**). Android compares this number to decide "is this newer?" The friendly name people see ("1.4.0") is the *version name*; the *code* is the number Android actually checks.

### The exact commands you run

On your computer (Git Bash on Windows, or any terminal), in the project folder:

```bash
./build-apk.sh
```

That one command does everything. On Windows there are also `build-apk.bat` / `build-apk.ps1` versions of the same idea. What the script does, step by step:

1. **Checks the setup** — the app's live settings file exists, and the signing file (`keystore.properties`) is present. If not, it stops with a clear message instead of building a broken app.
2. **Builds `shared` first** — the shared rule-book is compiled. (Order matters! The app and server read shared's *built* output. An old build of shared once caused a confusing error — "TalkSessions is not exported" — when in truth the export existed and only the built copy was stale. The script now rebuilds shared first and *checks* the export is really there before going on.)
3. **Builds the server** — a safety check that the server code also compiles.
4. **Builds the web app** — TypeScript checks all the code, then Vite packs it into fast files (~7 seconds).
5. **Capacitor sync** — copies the packed web app into the Android project and updates the plugins.
6. **Gradle builds the release** — `assembleRelease` (the APK) and `bundleRelease` (the AAB), stamped with your signing key.
7. **Copies the results** to `release/Voxa.apk` and `release/Voxa.aab` and prints their sizes and fingerprint (SHA-256 hash — a unique ID string for the file).

Because every build uses the **same key** and a **higher version code**, a new APK installs **over** the old one — no uninstall, accounts and friends are kept.

---

## 7. How it was set up and deployed

"Deployed" means: put on the internet so real phones can use it.

### What is installed on your computer, and why

| Tool | Why you need it |
|---|---|
| **Node.js** (with npm) | Runs the app builder, the server on your computer, and installs all the code libraries. npm is its app store for code parts. |
| **JDK 17** | Gradle and the Android build tools are Java programs. No JDK, no APK. |
| **Android SDK** | Google's toolbox for building Android apps — Gradle uses it under the hood. |
| **Git** | Saves the code's history and sends it to GitHub. |
| **A code editor** (VS Code) | Where code is read and changed. |

### How the backend is deployed on Render

1. The code lives on **GitHub** (your repo, `Shivamani-ragipani/Voxa-app`).
2. Render is connected to that repo. Every `git push` makes Render rebuild and restart the server automatically (usually 1–3 minutes).
3. Render follows the recipe in `render.yaml`: install everything, build `shared`, build `server`, then start the server. It checks the server's health at the `/health` address — which now also checks the database connection for real.
4. The server's public address is `https://voxa-server-eeo8.onrender.com`. That address is baked into the app at build time.
5. **Free-plan limit:** the server sleeps after ~15 idle minutes; the first request can take up to a minute while it wakes. The app warms it in the background at open, and the server being asleep never loses data — it only adds a wait.

### How Supabase, Firebase, and TURN are connected

- **Supabase** — the app talks to it directly for login, profiles, friends, photos (using the *publishable* key, which is safe to have in the app — the database rules are the real guard). The **server** talks to it with the *secret* key to check friendships when relaying. The database was set up by running the SQL files in the `supabase/` folder, one by one, in Supabase's SQL Editor.
- **Firebase** — you created a Firebase project (`android-voxa`) and registered the Android app (`app.voxa`). Its settings file, `google-services.json`, sits in the Android project so the app can receive pushes. The **server** sends pushes using a **service account** — a robot login for Firebase — whose key file's contents are pasted into Render as one environment variable.
- **ExpressTURN** — you signed up (no card), got a username and password for their relay (`free.expressturn.com:3478`), and put those three values into Render. When a phone asks the server "where can voice go?", the server hands it the STUN address and your TURN relay with those credentials.

### Every environment variable, in plain words

An **environment variable** is a setting given to a program from *outside* its code — like a note pinned to the office door instead of printed in the rulebook. Secrets live here so they never appear in the code or on GitHub. (No real values are shown here — only what each one is.)

**On Render (the server's notes):**

| Variable | What it is | Where it comes from | If it is wrong |
|---|---|---|---|
| `SUPABASE_URL` | The address of your Supabase project | Supabase → Project Settings → API | The server cannot check friendships → **it drops every talk and poke** (this exact mistake happened once; the fix was pasting the right project's values) |
| `SUPABASE_SERVICE_ROLE_KEY` | The **secret** all-powerful key for your Supabase project | Same page as above — the one marked *secret* / *service_role* | Same as above. This must be the secret key, **not** the publishable one. Keep it out of GitHub and chat |
| `SUPABASE_JWKS_URL` | The public address where the server downloads Supabase's login-badge stamps, to verify user tokens | Built from your project address | Users' connections get rejected as "unauthorized" |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | The whole Firebase robot-login file, pasted as one value | Firebase → Project settings → Service accounts → Generate new private key | Pokes and talk wake-ups to closed apps stop; in-app messages still work. The server logs say `fcm_not_configured` |
| `TURN_URLS` | The relay's address (`turn:free.expressturn.com:3478`) | Your ExpressTURN dashboard | Voice on hard networks (mostly mobile data) fails to connect; Wi-Fi talks still work |
| `TURN_STATIC_USERNAME` / `TURN_STATIC_CREDENTIAL` | The relay's username and password | ExpressTURN dashboard | Same as above — the relay refuses the phones |
| `CLOUDFLARE_TURN_KEY_ID` / `CLOUDFLARE_TURN_API_TOKEN` | An *alternative* TURN (Cloudflare's). **Left empty on purpose** — Voxa uses ExpressTURN | — | If filled by accident, the server would prefer Cloudflare and ignore ExpressTURN |
| `TURN_SECRET` | A *third* TURN style (your own coturn server). Also empty on purpose | — | Same warning as above |
| `CORS_ORIGINS` | Which websites may call the server's API. Voxa uses `*` (any) — safe here because every real action still needs a valid login token | Set by you | Too strict = the app cannot reach the API |
| `PORT` | The door number the server listens on | **Render sets this itself** — never set it by hand | Setting it wrong can stop the server from starting |
| `NODE_ENV` | Tells the code "this is the real, public run" (`production`) | Set in render.yaml | In the wrong mode, the server may accept test shortcuts — it must stay `production` |

**Inside the app (baked in at build time, in `client/.env.production` — these are *not* secrets):**

| Variable | What it is | If it is wrong |
|---|---|---|
| `VITE_SUPABASE_URL` | Same Supabase address, for the app | The app shows "Voxa isn't configured" |
| `VITE_SUPABASE_ANON_KEY` | The **publishable** key — safe to ship inside the app; the database rules (RLS) are the real protection | Login and data stop working |
| `VITE_BACKEND_URL` | The Render server's address | Voice setup and TURN addresses cannot be fetched |
| `VITE_PUSH_ENABLED` | The on-switch for push registration (`true`) | Phones never register for pushes, so closed-app notifications stop |
| `VITE_DEMO_MODE` | `false` for the real app. Demo mode is an offline pretend version used while designing | If `true`, the app would use fake local data instead of the real backend |

---

## 8. How to run it and test it

### Run it on your computer

```bash
# from the project folder — starts the app AND the server together
npm run dev
```

The app opens in your browser (the terminal prints the address, usually `http://localhost:5173`). The browser version is good for design and flow checks; real voice testing needs the phones, because push and the loudspeaker route are Android-only.

Useful checks before any release:

```bash
npm run typecheck   # TypeScript checks every workspace (shared first)
npm run build       # builds shared → server → client
npm test            # runs all 30 automatic tests
./build-apk.sh      # the full release build (section 6)
```

### Test it with two phones

The short honest checklist (the full 12-case matrix is in `TEST-REPORT-1.4.0.md`):

1. Install the same new APK on both phones. Open the app once on each (this registers each phone for pushes).
2. Add each other by PIN, accept, and hold-to-talk on the **same Wi-Fi** — "Live" should feel instant.
3. Back-and-forth, 10 quick exchanges — after every release, the other phone's "Receiving" must clear in about a second.
4. Kill the sender's app mid-talk — the receiver's "Receiving" must clear within ~4 seconds.
5. Close the app on phone 2 and talk from phone 1 — the "…is talking" notification should arrive; tap it and you are live in ~1–2 seconds.
6. Both phones on **mobile data** — it should still connect (this is the TURN relay's job).
7. Receiver on **silent** — no loud sound (Android's rule), but a vibration and an on-screen warning.
8. Also walk the full app once: sign up, login, profile, PIN, add, decline, remove, block, poke (app open and closed), settings, delete account.

### Where to look when something breaks

- **The debug panel (in the app):** on a friend's Talk screen, **long-press their name card** (~1 second). It shows the signaling counts, both connections' states, whether TURN details arrived, whether audio packets are really arriving, and the **"Last talk timeline"** — press → offer → answer → connected, in milliseconds. This panel is how you prove where a talk stopped.
- **Render logs (the server's diary):** Render → voxa-server → Logs. Every message decision is written: `signal relayed` or `signal dropped` with the reason, `poke push` / `talk push` results, and friendship-check timing. If voice fails, this log says exactly which step refused.
- **`/health`:** open `https://voxa-server-eeo8.onrender.com/health` in a browser. It should answer `ok: true` with `relay: "supabase"` and `db: "up"`. If `db` says `down`, the problem is the server↔Supabase connection (check the two Supabase variables on Render first).
- **Supabase dashboard:** check the tables directly (`profiles`, `friendships`) when friends/requests look wrong, and Authentication → Users when login looks wrong.
- **The golden rule from Voxa's own history:** the app, the server log, and the database each tell one part of the story. The big bugs (a wrong key on Render, a lost talk-end) were all solved by reading the *server's diary*, not by guessing from the phone screen.

---

## 9. Ready-made answers for when people ask

Practice these out loud. They are all true to the code.

### The 30-second answer — "What did you build and how?"

> "I built Voxa, a voice-only walkie-talkie app for Android. You hold a button and talk, your friend hears you live — nothing is recorded. The screens are built with React and TypeScript and wrapped into an Android app with Capacitor. The live voice uses WebRTC, the same technology as Google Meet, and my own small server on Node.js passes the call-setup messages between phones and checks that only accepted friends can talk. Login, profiles, and friendships live in Supabase, push notifications come from Firebase, and a free TURN relay helps calls connect on mobile networks."

### The 2-minute answer

> "Voxa is a walkie-talkie app: hold the orb, talk, release. Friends are added by a secret PIN, not by phone number, and only accepted friends can reach you.
>
> Technically it's three parts. The **client** is a React + TypeScript app, packaged as a real Android app with Capacitor — plus one small piece of native Java code I needed because a web app can't control the loudspeaker or volume. The **server** is Node.js with Express and WebSockets, hosted free on Render. It does three jobs: it relays the WebRTC setup messages — that's called signaling — it checks the friendship rules before relaying anything, and it sends Firebase pushes to wake phones. The **data** lives in Supabase — Postgres with row-level security, so the database itself enforces who can see what.
>
> The interesting engineering is the voice. Connections to online friends are kept warm from sign-in, so pressing the button just unmutes a mic track — there's no dialing wait. Every talk is a session with an ID and a heartbeat, and the receiving phone only shows 'Receiving' while heartbeats *and* real audio are arriving, so that status can never get stuck. When a direct connection is impossible — mostly on mobile data — the voice goes through a TURN relay, still encrypted. Nothing is ever recorded; there's literally no code path that saves audio."

### Questions and answers

**1. What is your tech stack?**
"TypeScript everywhere. React + Vite + Tailwind for the screens, Capacitor for the Android app, Node.js + Express + WebSockets for the server, Supabase (Postgres) for data and login, Firebase for push, WebRTC with Opus for voice, ExpressTURN as the relay, Render for hosting, GitHub for code."

**2. Which language did you use?**
"TypeScript for the app, the server, and the shared rules — one language for the whole project. Plus one small Java class for Android audio routing, and SQL for the database setup."

**3. How does the voice travel between phones?**
"WebRTC builds an encrypted voice path directly between the two phones. Small packets of compressed voice, about 50 a second. My server is not in the voice path at all — it only carries the setup messages before the talk."

**4. What is WebRTC?**
"A live audio/video engine built into every browser and Android WebView. It's what Google Meet uses. It handles the hard parts — compression, encryption, dealing with home routers — for free."

**5. What is signaling?**
"The setup messages before a call: 'I want to talk', 'here's my address', 'okay, I hear you'. WebRTC doesn't carry these itself, so my server passes them between the phones over a WebSocket — a connection that stays open, so messages are instant."

**6. Why do you need a TURN server?**
"Some networks — mainly mobile carriers — hide phones so strictly that the two phones can't reach each other directly. TURN is a relay in the middle that passes the voice along. It's a fallback: on the same Wi-Fi it's usually not used at all."

**7. What is STUN, then?**
"A tiny free service that tells your phone its public address — like asking 'what does my name tag say?' WebRTC needs that address to tell the other phone where to send voice."

**8. How is it so fast when I press the button?**
"The connection to each online friend is built when you sign in and kept warm. Each friend has their own muted copy of the microphone track. A press just unmutes that copy and sends one small message — no connection setup happens at press time."

**9. How much data does a call use?**
"Voice is capped at 32 kilobits per second with the Opus codec. With overhead, roughly 22 megabytes per hour of actual talking one-way. The TURN free tier is 1,000 gigabytes a month, and same-Wi-Fi talks don't use the relay at all."

**10. How does it work when my friend's phone is asleep?**
"Honestly — a closed app can't play live voice; Android doesn't allow it. So my server sends a high-priority Firebase push: 'X is talking — open Voxa.' One tap and they're connected in a second or two. If the app is open on any screen, the talk just plays live."

**11. How did you make the APK?**
"One script: `./build-apk.sh`. It builds the shared code, then the server, then the web app, syncs it into the Android project with Capacitor, and Gradle produces a signed APK for sharing and an AAB for the Play Store. The signing key is the same every time, so updates install over the old app."

**12. Is the voice recorded?**
"No — by design. There's no code that saves audio, no storage for it, no transcripts. The mic stream goes straight into the live connection. When you release the button, the track mutes. A talk leaves no trace, not even a 'call happened' record."

**13. How do you keep users safe and private?**
"Four layers. Friends only by PIN, and the server re-checks the friendship before relaying every talk. The database itself has row-level security — I attacked my own database in testing: you can't force a friendship, accept your own request, or see other users' emails. Voice is encrypted by WebRTC end to end. And PIN lookup is rate-limited so nobody can brute-force PINs."

**14. What was the hardest bug?**
"Voice messages were silently dropped for days while everything looked healthy. The cause: the server on Render had the wrong Supabase key, so every friendship check failed and the relay dropped messages — quietly. I proved it by writing a raw two-client test that connected to the production server and watched zero messages arrive, then fixed the key and watched all of them arrive. Lesson: log every decision, and test the real path, not a copy of it."

**15. What was the second hardest bug?**
"The 'Receiving' label getting stuck on when nobody was talking. It was cleared by only one message, and if that message got lost, it stuck forever. I fixed it properly: every talk is now a session with an ID and a 2-second heartbeat, and the receiver only shows 'Receiving' while heartbeats and real audio packets are arriving. Worst case it clears itself in about 4 seconds. I wrote unit tests for the session rules."

**16. Why is it a web app inside Android instead of a fully native app?**
"Speed of building and one codebase. The honest trade-off: a backgrounded WebView can't run WebRTC, so reaching a closed app needs the push-notification route. For this app — friends, walkie-talkie — that trade is worth it, and the one place native code was truly needed, the loudspeaker route, I wrote natively."

**17. Why didn't you use LiveKit or a ready-made voice platform?**
"I evaluated it. LiveKit is an SFU — all voice flows through a media server. That adds a hop compared to direct phone-to-phone, it can't self-host on a free tier (it needs UDP ports and more memory than free hosting gives), and group calls aren't what Voxa is. For two-person talks, plain WebRTC is faster and free."

**18. How would you scale it to a million users?**
"The voice itself already scales — it's phone-to-phone, my server never touches it. The parts that would need work: the signaling server is one instance today; I'd run several behind a load balancer with a shared presence store like Redis. The friendship check is already cached for 30 seconds, which keeps database load low. Supabase and Firebase scale on their side. The architecture doesn't change; the signaling layer just gets wider."

**19. How do you test it?**
"30 automated tests: the permission rules, the talk-session state machine, and a two-client test that runs against the real signaling server and checks the whole message family plus the disconnect broadcast. Plus a manual two-phone matrix — same Wi-Fi, mobile data, locked, asleep, silent, app closed — and a hidden debug panel in the app that shows the exact connect timeline in milliseconds. I don't claim a device test passed unless it ran on the phones."

**20. What does it cost to run?**
"Zero right now. Render free, Supabase free, Firebase free, ExpressTURN's free 1,000 GB. The only costs on the horizon are the one-time $25 Play Store account and, if the free server's sleeping becomes annoying, about $7 a month for an always-awake server."

**21. What would you improve next?**
"Three things: an always-awake server so the first connection of the day is instant; a native foreground service so talks can be *received* more reliably when the app is in the background; and the iOS version — Capacitor already supports it, but it needs a Mac and an Apple developer account."

**22. What is a monorepo, and why is this one?**
"One repository holding three projects — client, server, and shared. The shared part is the point: the friendship rules exist exactly once, and both the app and the server use them, so they can never disagree."

### "I built this with an AI coding assistant" — the honest explanation

> "I designed and directed this project, and I built it with an AI coding assistant as my pair programmer. I made the product decisions — the features, the privacy rules, the design, what 'done' means — and I did all the real-world parts myself: creating the accounts, running the database setup, deploying the server, building and signing the APKs, and testing on two physical phones.
>
> I don't hide the AI's role, because the interesting part isn't who typed the code — it's that I can explain every part of how it works, I caught real bugs by reading logs and testing claims instead of trusting them, and when the assistant's first answer about a build failure could have been a guess, the actual cause was proven by reproducing the error. What I personally learned: how WebRTC, signaling, NAT and TURN really work, how database-level security differs from app-level checks, how Android's battery and silent rules limit what any app can do, and how to verify a system end to end. If you ask me how any part works, I can walk you through it — that's what building it taught me."

---

## 10. Simple glossary

Every technical word used in this file, in one line each.

- **API** — a fixed set of doors through which programs ask each other for things.
- **APK** — the installable Android app file you share and tap to install.
- **AAB** — the app file you upload to the Play Store instead of an APK.
- **Backend / server** — the part of the app that runs on the internet, not on your phone.
- **Bucket** — a folder for files inside Supabase Storage.
- **Capacitor** — the bridge that wraps a web app into a real Android app.
- **CGNAT / symmetric NAT** — the strict way mobile carriers hide phones, which often blocks direct connections.
- **Codec** — a program that squeezes sound or video smaller and un-squeezes it (Opus is one).
- **CORS** — a rule list saying which websites may call a server's API.
- **Database** — organized storage; think of a very smart spreadsheet.
- **Deploy** — to put code on the internet so real users can use it.
- **Doze** — Android's battery sleep mode for unused apps.
- **DTLS-SRTP** — the encryption WebRTC uses to scramble voice on the way.
- **Environment variable** — a setting given to a program from outside its code; where secrets live.
- **Express** — the small framework Voxa's server is built with.
- **Firebase / FCM** — Google's service for sending push notifications to phones.
- **Frontend / client** — the part of the app on your phone, the screens you touch.
- **Gradle** — the machine that builds Android apps.
- **Hash** — a one-way scramble of data (like a password) that can't be unscrambled.
- **Heartbeat** — a tiny "I'm still here" message sent on a timer.
- **ICE** — WebRTC's process for finding a working path between two phones (it tries direct, then relay).
- **JDK** — the Java tools needed to run Android's build machine.
- **Jitter buffer** — a tiny waiting room (50 ms in Voxa) that smooths uneven packet arrivals.
- **Keystore / signing key** — the private stamp every APK must carry; losing it means never updating the app again.
- **Monorepo** — one code folder holding several projects that work together.
- **NAT** — the system that lets many home devices share one public internet address.
- **Node.js** — the program that runs JavaScript/TypeScript on a server.
- **npm** — Node's store and installer for code parts.
- **Opus** — the voice compressor inside WebRTC; small and clear.
- **Packet** — one small piece of data traveling on the internet; voice is sent as ~50 per second.
- **PIN** — in Voxa, your 8-character friend code (not a bank PIN).
- **Polling** — asking "anything new?" again and again on a timer.
- **Presence** — whether a friend's phone is really connected right now.
- **Push notification** — a message Google's servers deliver to a phone, even waking the app to show it.
- **React** — the tool Voxa's screens are built with, out of small pieces.
- **Realtime** — updates that arrive the moment they happen, without asking again.
- **Relay** — a middleman server that passes data along when a direct path fails (TURN).
- **Render** — the hosting service running Voxa's server.
- **RLS (Row Level Security)** — database rules that decide who may see or change each row.
- **Service account** — a robot login a server uses to sign into a service like Firebase.
- **Session (talk session)** — one press-and-talk turn, with its own ID.
- **Signaling** — the setup messages exchanged before and during a WebRTC connection.
- **SQL** — the language used to talk to databases and set them up.
- **STUN** — a free service that tells a device its public internet address.
- **Supabase** — the rented backend building: database, login, and file storage in one.
- **Token** — a temporary ID badge proving who you are to a server.
- **TURN** — the relay protocol for voice when a direct connection is impossible.
- **TypeScript** — JavaScript with safety checks; Voxa's main language.
- **Version code** — the counting number (13 for Voxa 1.4.0) Android uses to know an update is newer.
- **Vite** — the fast builder that packs the web app.
- **WebRTC** — the built-in live voice/video engine in browsers and WebViews.
- **WebSocket** — a connection between two computers that stays open, so messages pass instantly both ways.
- **WebView** — the browser window inside an Android app that shows web content.

---

*Written from the actual Voxa code (version 1.4.0, version code 13). If a detail ever disagrees with the code, the code is right — and this file should be fixed.*
