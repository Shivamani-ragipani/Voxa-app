import { Capacitor, registerPlugin } from "@capacitor/core";
import { diag } from "./diag";

/**
 * Native audio routing for incoming voice (Android).
 *
 * A WebView cannot set the Android audio mode, hold audio focus, force
 * the loudspeaker, or change the stream volume — that needs the small
 * native AudioRoute plugin (AudioRoutePlugin.java). While a friend is
 * talking, the engine engages it: MODE_IN_COMMUNICATION + audio focus +
 * loudspeaker (unless a headset/Bluetooth device is connected), and —
 * with the "Always play loud" setting on — playback volume raised to
 * max, with the user's original volumes restored when the talk ends.
 *
 * Honest platform limits: Android does NOT let an app override a phone
 * that is on silent or Do Not Disturb. The engine checks the ringer
 * mode and warns + vibrates instead of pretending otherwise.
 *
 * On web (dev/demo) every call is a safe no-op.
 */
export interface AudioStatus {
  ringerMode: number; // 0 silent, 1 vibrate, 2 normal
  speakerOn: boolean;
  headset: boolean;
  musicVol: number;
  musicMax: number;
  callVol: number;
  callMax: number;
}

interface AudioRouteNative {
  engage(options: { loud: boolean }): Promise<void>;
  release(): Promise<void>;
  status(): Promise<AudioStatus>;
  isBatteryExempt(): Promise<{ exempt: boolean }>;
  requestBatteryExemption(): Promise<void>;
  startListening(): Promise<void>;
  stopListening(): Promise<void>;
  openNotificationSettings(): Promise<void>;
  canUseFullScreenIntent(): Promise<{ allowed: boolean }>;
}

const native = registerPlugin<AudioRouteNative>("AudioRoute");
const isNative = Capacitor.isNativePlatform();

export const audioRoute = {
  async engage(loud: boolean): Promise<void> {
    if (!isNative) return;
    try {
      await native.engage({ loud });
      const s = await native.status();
      diag.setRoute(`mode=voice-comm speaker=${s.speakerOn} headset=${s.headset} vol=${s.callVol}/${s.callMax} ringer=${s.ringerMode}`);
    } catch { /* routing is best-effort; audio still plays */ }
  },
  async release(): Promise<void> {
    if (!isNative) return;
    try { await native.release(); diag.setRoute("released"); } catch { /* ignore */ }
  },
  async status(): Promise<AudioStatus | null> {
    if (!isNative) return null;
    try { return await native.status(); } catch { return null; }
  },
  /** Is the app exempt from battery optimisation? null on web. */
  async batteryExempt(): Promise<boolean | null> {
    if (!isNative) return null;
    try { const r = await native.isBatteryExempt(); return !!r.exempt; } catch { return null; }
  },
  /** Ask Android for the exemption (system prompt / settings page). */
  async requestBatteryExemption(): Promise<void> {
    if (!isNative) return;
    try { await native.requestBatteryExemption(); } catch { /* user can still do it by hand in system settings */ }
  },
  /** Start the Listening foreground service (background reach). */
  async startListening(): Promise<void> {
    if (!isNative) return;
    try { await native.startListening(); } catch { /* OEM may refuse; FCM push remains the fallback */ }
  },
  /** Stop the Listening foreground service. */
  async stopListening(): Promise<void> {
    if (!isNative) return;
    try { await native.stopListening(); } catch { /* ignore */ }
  },
  /** Open Voxa's system notification settings (wake setup guide). */
  async openNotificationSettings(): Promise<void> {
    if (!isNative) return;
    try { await native.openNotificationSettings(); } catch { /* user can find it by hand */ }
  },
  /** May an incoming talk open over the lock screen (Android 14+)?
   *  null on web / when the check fails. When false, wakes degrade
   *  to a tray notification — the exact "notification instead of
   *  direct voice" symptom — so Settings shows it honestly. */
  async fullScreenAllowed(): Promise<boolean | null> {
    if (!isNative) return null;
    try { const r = await native.canUseFullScreenIntent(); return !!r.allowed; } catch { return null; }
  },
};
