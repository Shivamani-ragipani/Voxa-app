import { Capacitor } from "@capacitor/core";
import { Haptics, ImpactStyle } from "@capacitor/haptics";
import { PushNotifications } from "@capacitor/push-notifications";
export async function tapHaptic(){ if(Capacitor.isNativePlatform()) await Haptics.impact({ style: ImpactStyle.Light }).catch(()=>{}); else if("vibrate" in navigator) navigator.vibrate(10); }
let pushListenersReady = false;
let tokenCallback: (t: string) => void = () => {};
export async function initPush(onToken:(t:string)=>void){
  if(!Capacitor.isNativePlatform()) return;
  tokenCallback = onToken;
  const perm = await PushNotifications.requestPermissions();
  if(perm.receive !== "granted") return;
  await PushNotifications.register();
  if(pushListenersReady) return;
  pushListenersReady = true;
  PushNotifications.addListener("registration", (t)=> tokenCallback(t.value));
  // High-priority (FCM data / APNs alert) pushes wake the device; tapping opens Talk screen via deep link in App.
  PushNotifications.addListener("pushNotificationActionPerformed", (a)=>{ const id=a.notification.data?.friendId; if(id) window.location.href=`/talk/${id}`; });
}
export function watchAudioRoute(onChange:()=>void){
  // Headset/Bluetooth route changes surface as devicechange; re-run getUserMedia in useVoice on next talk.
  navigator.mediaDevices?.addEventListener?.("devicechange", onChange);
}
