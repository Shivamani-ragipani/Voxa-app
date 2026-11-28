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
    // The channel the backend's FCM messages target: importance 5 (max)
    // so a poke arrives as a heads-up notification with sound and can
    // wake a locked phone. Android only; harmless elsewhere.
    if(Capacitor.getPlatform() === "android"){
      await PushNotifications.createChannel({ id: "voxa_alerts", name: "Pokes and talks", description: "A friend poked you or is trying to talk to you", importance: 5, visibility: 1, sound: "default", vibration: true }).catch(()=>{});
    }
    await PushNotifications.register();
    if(pushListenersReady) return;
    pushListenersReady = true;
    PushNotifications.addListener("registration", (t)=> tokenCallback(t.value));
    // High-priority (FCM data / APNs alert) pushes wake the device; tapping
    // opens the Talk screen. Navigate through the router (pushState +
    // popstate) instead of location.href, which would hard-reload the WebView.
    PushNotifications.addListener("pushNotificationActionPerformed", (a)=>{ const id=a.notification.data?.friendId; if(id){ window.history.pushState({}, "", `/talk/${id}`); window.dispatchEvent(new PopStateEvent("popstate")); } });
  }catch{ /* push is an enhancement — it must never break the app */ }
}
export function watchAudioRoute(onChange:()=>void){
  // Headset/Bluetooth route changes surface as devicechange; re-run getUserMedia in useVoice on next talk.
  navigator.mediaDevices?.addEventListener?.("devicechange", onChange);
}
