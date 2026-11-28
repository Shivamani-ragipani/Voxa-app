import { Capacitor } from "@capacitor/core";
import { Haptics, ImpactStyle } from "@capacitor/haptics";
import { PushNotifications } from "@capacitor/push-notifications";
export async function tapHaptic(){ if(Capacitor.isNativePlatform()) await Haptics.impact({ style: ImpactStyle.Light }).catch(()=>{}); else if("vibrate" in navigator) navigator.vibrate(10); }
let pushListenersReady = false;
let tokenCallback: (t: string) => void = () => {};
// Push *registration* talks to Firebase, which only exists inside the Android
// build once google-services.json is added (client/android/app/). Without it,
// the push plugin's native register() calls FirebaseMessaging.getInstance(),
// which throws "Default FirebaseApp is not initialized" and kills the whole
// app — a native crash that no JS try/catch can catch (this was the
// 2026-11-28 "Voxa keeps stopping" crash loop on the permission primer).
// Registration therefore stays OFF until a build is made with
// VITE_PUSH_ENABLED=true AND google-services.json present. Push *sending*
// (server-side FCM for pokes) is wired since 1.3.5 — it activates when
// the Firebase project exists and the service account is in Render env.
const PUSH_READY = import.meta.env.VITE_PUSH_ENABLED === "true";
export async function requestNotificationPermission(){
  // Asking for the notification *permission* is a plain Android API call in
  // the plugin and never touches Firebase — safe with or without FCM setup.
  if(!Capacitor.isNativePlatform()) return;
  try{ await PushNotifications.requestPermissions(); }catch{ /* asked again later */ }
}
export async function initPush(onToken:(t:string)=>void){
  if(!Capacitor.isNativePlatform() || !PUSH_READY) return;
  try{
    tokenCallback = onToken;
    const perm = await PushNotifications.requestPermissions();
    if(perm.receive !== "granted") return;
    // Notification channels (1.5.0) — one per kind, each with the
    // importance its job deserves. Android only; harmless elsewhere.
    //   voxa_talk      live talk wake-ups: heads-up, sound, vibration
    //   voxa_pokes     pokes: heads-up, playful
    //   voxa_social    friend requests / acceptances: standard
    //   voxa_listening the foreground service's ongoing line: silent
    // (voxa_alerts from earlier versions is kept so in-flight pushes
    // from an older server still land somewhere sensible.)
    if(Capacitor.getPlatform() === "android"){
      const mk = (c: Parameters<typeof PushNotifications.createChannel>[0]) => PushNotifications.createChannel(c).catch(()=>{});
      await mk({ id: "voxa_talk", name: "Live talk", description: "A friend is talking to you right now", importance: 5, visibility: 1, sound: "default", vibration: true });
      await mk({ id: "voxa_pokes", name: "Pokes", description: "A friend poked you", importance: 5, visibility: 1, sound: "default", vibration: true });
      await mk({ id: "voxa_social", name: "Friend requests", description: "Requests and acceptances", importance: 3, visibility: 1, sound: "default", vibration: false });
      await mk({ id: "voxa_listening", name: "Listening", description: "Shown while Voxa stays ready to receive talks in the background", importance: 2, visibility: 1, vibration: false });
      await mk({ id: "voxa_alerts", name: "Pokes and talks", description: "A friend poked you or is trying to talk to you", importance: 5, visibility: 1, sound: "default", vibration: true });
    }
    await PushNotifications.register();
    if(pushListenersReady) return;
    pushListenersReady = true;
    PushNotifications.addListener("registration", (t)=> tokenCallback(t.value));
    // Foreground deliveries are remembered so a talk notification can
    // be removed the moment the talk ends (no stuck notifications).
    PushNotifications.addListener("pushNotificationReceived", (n)=>{
      const d = n.data as { friendId?: string; kind?: string } | undefined;
      if(d?.friendId && d?.kind) delivered.push({ id: n.id, friendId: d.friendId, kind: d.kind });
      if(delivered.length > 30) delivered.splice(0, delivered.length - 30);
    });
    // Tapping a notification deep-links to the right screen for its
    // kind — talk and poke to that friend's Talk screen, a request to
    // Requests, an acceptance Home. Works from cold start too: the
    // plugin queues the tap until this listener is registered.
    // Navigate through the router (pushState + popstate) instead of
    // location.href, which would hard-reload the WebView.
    PushNotifications.addListener("pushNotificationActionPerformed", (a)=>{
      const d = a.notification.data as { friendId?: string; kind?: string; sess?: string; ts?: string } | undefined;
      const id = d?.friendId; const kind = d?.kind ?? "talk";
      // A talk push is a wake-up for a LIVE moment (1.5.1): if FCM
      // delivered it late, or its session already ended on this
      // phone, it must not yank the user into a Talk screen for a
      // talk that is over. (It never sets "talking" UI by itself —
      // only the live session machinery can do that.)
      if (kind === "talk") {
        const ts = d?.ts ? Number(d.ts) : NaN;
        if (Number.isFinite(ts) && Date.now() - ts > 15_000) return;
        if (d?.sess && endedSessions.has(d.sess)) return;
      }
      let path = "/";
      if(kind === "request") path = "/requests";
      else if(id && (kind === "talk" || kind === "poke")) path = `/talk/${id}?via=${kind}`;
      else if(id) path = `/talk/${id}`;
      window.history.pushState({}, "", path);
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
  }catch{ /* push is an enhancement — it must never break the app */ }
}
interface Delivered { id: string; friendId: string; kind: string }
const delivered: Delivered[] = [];
/** Talk sessions this phone has seen END (1.5.1) — a late push for
 *  one of these is ignored. Bounded so it can't grow forever. */
const endedSessions = new Set<string>();
export function noteSessionEnded(sess: string): void {
  if (!sess) return;
  endedSessions.add(sess);
  if (endedSessions.size > 50) { const first = endedSessions.values().next().value; if (first) endedSessions.delete(first); }
}
/** Remove a friend's delivered talk notifications (talk ended while
 *  the app is alive). Background/killed-state notifications are
 *  managed by Android and clear on tap — the OS owns those. */
export async function clearDeliveredFor(friendId: string, kind?: string){
  if(!Capacitor.isNativePlatform()) return;
  const mine = delivered.filter(d=> d.friendId === friendId && (!kind || d.kind === kind));
  if(!mine.length) return;
  for(const d of mine){ const i = delivered.indexOf(d); if(i >= 0) delivered.splice(i, 1); }
  // The plugin's type wants full notification objects; the native
  // side only reads the id, so the id-only shape is correct at runtime.
  try{ await PushNotifications.removeDeliveredNotifications({ notifications: mine.map(d=>({ id: d.id })) as unknown as import("@capacitor/push-notifications").PushNotificationSchema[] }); }catch{ /* best-effort */ }
}
export function watchAudioRoute(onChange:()=>void){
  // Headset/Bluetooth route changes surface as devicechange; re-run getUserMedia in useVoice on next talk.
  navigator.mediaDevices?.addEventListener?.("devicechange", onChange);
}
