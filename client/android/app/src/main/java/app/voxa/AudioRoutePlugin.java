package app.voxa;

import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.net.Uri;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * AudioRoute — native audio routing for incoming voice.
 *
 * A WebView cannot set the Android audio mode, hold audio focus, force
 * the loudspeaker, or change stream volume, so the JS engine calls this
 * while a friend is talking:
 *   engage(loud): MODE_IN_COMMUNICATION + audio focus + loudspeaker
 *     (unless a wired/Bluetooth headset is connected) and, when loud,
 *     voice-call + music volumes raised to max (originals saved).
 *   release():    restore saved volumes, speaker state and audio mode,
 *     abandon audio focus.
 *   status():     ringer mode, route and volume snapshot for the UI and
 *     the debug panel. Android does NOT allow overriding silent mode or
 *     Do Not Disturb — status() exposes the ringer mode so the app can
 *     warn honestly instead of failing silently.
 */
@CapacitorPlugin(name = "AudioRoute")
public class AudioRoutePlugin extends Plugin {

    private AudioManager am;
    private AudioFocusRequest focusRequest;
    private WifiManager.WifiLock wifiLock;
    private boolean engaged = false;
    private int savedMode = -999;
    private boolean savedSpeaker = false;
    private int savedCallVol = -1;
    private int savedMusicVol = -1;

    private AudioManager audio() {
        if (am == null) am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        return am;
    }

    private boolean headsetConnected(AudioManager m) {
        // Classic routing queries; deprecated in favour of device lists on
        // newer APIs but still accurate for "is something plugged/paired".
        //noinspection deprecation
        return m.isWiredHeadsetOn() || m.isBluetoothA2dpOn() || m.isBluetoothScoOn();
    }

    @PluginMethod
    public void engage(PluginCall call) {
        try {
            AudioManager m = audio();
            boolean loud = Boolean.TRUE.equals(call.getBoolean("loud", false));
            if (!engaged) {
                savedMode = m.getMode();
                savedSpeaker = m.isSpeakerphoneOn();
                savedCallVol = m.getStreamVolume(AudioManager.STREAM_VOICE_CALL);
                savedMusicVol = m.getStreamVolume(AudioManager.STREAM_MUSIC);
                engaged = true;
            }
            m.setMode(AudioManager.MODE_IN_COMMUNICATION);
            if (!headsetConnected(m)) m.setSpeakerphoneOn(true);
            acquireWifiLock();
            // Audio focus so other apps duck/stop while a friend talks.
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                AudioAttributes attrs = new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build();
                focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                        .setAudioAttributes(attrs)
                        .setWillPauseWhenDucked(false)
                        .build();
                m.requestAudioFocus(focusRequest);
            } else {
                //noinspection deprecation
                m.requestAudioFocus(null, AudioManager.STREAM_VOICE_CALL, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT);
            }
            if (loud) {
                m.setStreamVolume(AudioManager.STREAM_VOICE_CALL, m.getStreamMaxVolume(AudioManager.STREAM_VOICE_CALL), 0);
                m.setStreamVolume(AudioManager.STREAM_MUSIC, m.getStreamMaxVolume(AudioManager.STREAM_MUSIC), 0);
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("engage failed: " + e.getMessage());
        }
    }

    /**
     * Wi-Fi lock for the duration of a talk (1.7.1). Android's Wi-Fi
     * power saving batches packets when the radio dozes, which on
     * the same network shows up as choppy, bursty voice even with a
     * perfect signal. FULL_LOW_LATENCY (API 29+) asks the radio to
     * stay responsive; older devices get FULL_HIGH_PERF. The lock is
     * non-reference-counted and released in release() — it is only
     * ever held while a talk is actually playing.
     */
    private void acquireWifiLock() {
        try {
            if (wifiLock != null && wifiLock.isHeld()) return;
            WifiManager wm = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wm == null) return;
            int mode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                    ? WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                    : WifiManager.WIFI_MODE_FULL_HIGH_PERF;
            wifiLock = wm.createWifiLock(mode, "voxa:talk");
            wifiLock.setReferenceCounted(false);
            wifiLock.acquire();
        } catch (Exception ignored) { /* voice still works without it */ }
    }

    private void releaseWifiLock() {
        try { if (wifiLock != null && wifiLock.isHeld()) wifiLock.release(); } catch (Exception ignored) {}
        wifiLock = null;
    }

    @PluginMethod
    public void release(PluginCall call) {
        try {
            AudioManager m = audio();
            releaseWifiLock();
            if (engaged) {
                if (savedCallVol >= 0) m.setStreamVolume(AudioManager.STREAM_VOICE_CALL, savedCallVol, 0);
                if (savedMusicVol >= 0) m.setStreamVolume(AudioManager.STREAM_MUSIC, savedMusicVol, 0);
                m.setSpeakerphoneOn(savedSpeaker);
                if (savedMode != -999) m.setMode(savedMode);
                engaged = false;
                savedCallVol = -1;
                savedMusicVol = -1;
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                if (focusRequest != null) { m.abandonAudioFocusRequest(focusRequest); focusRequest = null; }
            } else {
                //noinspection deprecation
                m.abandonAudioFocus(null);
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("release failed: " + e.getMessage());
        }
    }

    /**
     * Battery-optimisation exemption: Android's Doze/battery saver is
     * the main reason a backgrounded app stops receiving talks. The app
     * can only ASK — the system shows the prompt (or the settings
     * page) and the user decides. isBatteryExempt reports the state so
     * the Settings screen can show it honestly.
     */
    @PluginMethod
    public void isBatteryExempt(PluginCall call) {
        try {
            PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
            JSObject out = new JSObject();
            out.put("exempt", pm != null && pm.isIgnoringBatteryOptimizations(getContext().getPackageName()));
            call.resolve(out);
        } catch (Exception e) {
            call.reject("battery check failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void requestBatteryExemption(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
            intent.setData(Uri.parse("package:" + getContext().getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            try {
                Intent fallback = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(fallback);
                call.resolve();
            } catch (Exception e2) {
                call.reject("battery settings failed: " + e2.getMessage());
            }
        }
    }

    /**
     * Listening foreground service control (1.5.0). The app calls
     * startListening as it is backgrounded (a legal foreground start
     * on Android 12–15) so the process — and with it the WebSocket
     * and WebRTC engines — stays alive to receive and PLAY talks
     * with the screen off. stopListening runs when the app returns
     * to the foreground or the user taps Stop on the notification.
     */
    @PluginMethod
    public void startListening(PluginCall call) {
        try {
            Intent i = new Intent(getContext(), ListeningService.class);
            i.setAction(ListeningService.ACTION_START);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) getContext().startForegroundService(i);
            else getContext().startService(i);
            call.resolve();
        } catch (Exception e) {
            // Android may refuse (rare OEM limits). Background reach
            // then falls back to the FCM talk push. Never crash.
            call.reject("listening start failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void stopListening(PluginCall call) {
        try {
            Intent i = new Intent(getContext(), ListeningService.class);
            i.setAction(ListeningService.ACTION_STOP);
            getContext().startService(i);
            call.resolve();
        } catch (Exception e) {
            call.reject("listening stop failed: " + e.getMessage());
        }
    }

    /**
     * Full-screen-intent permission (1.8.1): on Android 14+ the user
     * can revoke full-screen notifications, and then an incoming
     * talk's full-screen intent silently degrades to a tray
     * notification — "a notification instead of direct voice", with
     * nothing in the app ever saying why. Before Android 14 the
     * permission is granted at install, so this reports true.
     * The Settings screen shows the result honestly instead of a
     * blind "Open settings" button.
     */
    @PluginMethod
    public void canUseFullScreenIntent(PluginCall call) {
        try {
            boolean allowed = true;
            if (Build.VERSION.SDK_INT >= 34) {
                android.app.NotificationManager nm = (android.app.NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) allowed = nm.canUseFullScreenIntent();
            }
            JSObject out = new JSObject();
            out.put("allowed", allowed);
            call.resolve(out);
        } catch (Exception e) {
            call.reject("full-screen check failed: " + e.getMessage());
        }
    }

    /** Open Voxa's system notification settings (1.7.0): where the
     *  user allows notifications and, on Android 14+, full-screen
     *  notifications — both needed for a talk to wake the phone and
     *  open over the lock screen like a call. */
    @PluginMethod
    public void openNotificationSettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
            intent.putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("notification settings failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void status(PluginCall call) {
        try {
            AudioManager m = audio();
            JSObject out = new JSObject();
            out.put("ringerMode", m.getRingerMode());
            out.put("speakerOn", m.isSpeakerphoneOn());
            out.put("headset", headsetConnected(m));
            out.put("musicVol", m.getStreamVolume(AudioManager.STREAM_MUSIC));
            out.put("musicMax", m.getStreamMaxVolume(AudioManager.STREAM_MUSIC));
            out.put("callVol", m.getStreamVolume(AudioManager.STREAM_VOICE_CALL));
            out.put("callMax", m.getStreamMaxVolume(AudioManager.STREAM_VOICE_CALL));
            call.resolve(out);
        } catch (Exception e) {
            call.reject("status failed: " + e.getMessage());
        }
    }
}
