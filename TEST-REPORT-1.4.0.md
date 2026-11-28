# Voxa 1.4.0 — test report (2026-11-28)

Legend: **RAN** = Bunny executed it and saw the result. **DEVICE** = only
real phones can prove it; the exact steps are given. Nothing marked RAN
was simulated in prose — each line names what actually ran.

## Automated — ran here

| # | Test | Result |
|---|------|--------|
| 1 | Server test suite (vitest): API rules, PIN/friendship/poke rules | RAN — 18/18 pass |
| 2 | Talk-session state machine (shared, 9 cases): heartbeat stop → expires; no-audio → expires at 5 s; audio stall → expires at 3 s; late talk-end for an old session can't kill a new one; stray ping can't resurrect a talk; peer replacement | RAN — 9/9 pass |
| 3 | Relay end-to-end simulation (real signaling server, in-memory mode, two WS clients): talk-start/talk-ping/talk-end delivered with session id intact | RAN — pass |
| 4 | Relay gates: unknown message type dropped; talk to a non-friend dropped | RAN — pass |
| 5 | Relay: disconnecting one client broadcasts `peer-offline` to its friend | RAN — pass |
| 6 | Production relay (live, Render) — two real accounts: offer/answer/ICE/poke delivered; poke push attempted (`no_tokens_registered` = FCM configured correctly) | RAN — pass (2026-11-28 21:37 IST, logs reviewed with owner) |
| 7 | Client + server + shared TypeScript (lint/typecheck) | RAN — clean |
| 8 | Production builds (client, server, shared) + Capacitor sync | RAN — pass |
| 9 | Presence rollout safety vs the live database: pre-v7 select fails 400, fallback select returns 200 (1.3.7) | RAN — pass |

## Device matrix — yours to run (two phones, 1.4.0 installed, server redeployed)

| # | Case | Expected |
|---|------|----------|
| D1 | Same Wi-Fi, both in app: hold to talk | "Live" almost instantly (pool pre-connected); debug panel timeline shows press → connected ≈ RTT only |
| D2 | Quick back-and-forth, 10 exchanges | No stuck "Receiving" after any release; state clears within ~1 s |
| D3 | Kill the sender app mid-talk (swipe away) | Receiver's "Receiving" clears within ~4 s (peer-offline + heartbeat expiry) |
| D4 | Receiver app closed → talk | High-priority notification "X is talking"; tap → in app, connected in ~1–2 s |
| D5 | Receiver screen locked, app open on Talk | Audio keeps playing (existing behaviour) |
| D6 | Receiver on silent | No loud audio (Android forbids it); vibration + on-screen warning instead |
| D7 | Receiver volume at minimum, ringer on | Voice plays loud (Always play loud), volume restored after |
| D8 | Both on mobile data | Connects via TURN relay; debug panel pair type shows relay |
| D9 | Wi-Fi → mobile data switch mid-talk | Brief gap, ICE restart reconnects; "Receiving" doesn't stick afterwards |
| D10 | Release the orb before "Live" | Receiver never shows "Receiving", or clears within ~5 s (no-audio expiry) |
| D11 | Both press at the same time | Latest talker wins on each screen; no stuck states after release |
| D12 | Full app pass: signup, login, profile, PIN, add, accept, decline, remove, block, poke (open + closed app), settings, delete account | All as in 1.3.x (unchanged flows) + poke push lands when app closed |

## Latency — before / after

Measured where measurable from here; the press-to-ear numbers live on
the phones and 1.4.0's debug panel now displays them per talk.

| Stage | Before (≤1.3.7) | After (1.4.0) |
|-------|-----------------|---------------|
| Relay friendship check | 2 Supabase round trips on most messages (5 s cache) | 30 s in-memory cache; relay logs show `pairCache: hit` + `pairMs` on misses |
| Press → audio path open | Negotiate on screen open; press trusted a possibly-dead offer; observed "Connecting…" for tens of seconds, sometimes forever | Connection pre-built at sign-in; press only unmutes + signals → audio as fast as the network RTT (target < 300 ms; read your real number in the debug panel timeline) |
| Receiver "Receiving" correctness | Cleared only by talk-end; a lost talk-end stuck it forever | Session + heartbeat + audio proof; worst-case clear ≈ 4 s |
| Reach a closed app | Poke push only | Talk wake push added (notification → tap → ~1–2 s to live) |
| Jitter buffer (RX) | 80 ms target | 50 ms target |
