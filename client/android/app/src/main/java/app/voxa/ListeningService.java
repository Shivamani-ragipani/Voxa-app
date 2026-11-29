package app.voxa;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

/**
 * ListeningService — a foreground service that keeps Voxa's process
 * (and therefore its WebView, WebSocket and WebRTC engines) alive
 * while the app is in the background, so a friend's talk can connect
 * and PLAY without the user opening the app.
 *
 * Android rules, honestly applied:
 *  - The service is started from the foreground (the app starts it
 *    as it is being backgrounded, which is allowed on Android 12–15)
 *    and runs with the mediaPlayback foreground-service type — the
 *    correct type for an app whose background job is playing live
 *    audio.
 *  - It cannot resurrect a force-stopped or swiped-away-and-killed
 *    app. From the killed state, the high-priority FCM talk push is
 *    the entry point; tapping it opens the app to the talk screen.
 *  - The ongoing notification is low-importance and silent (channel
 *    voxa_listening), with a Stop action. A partial wake lock is
 *    held while the service runs so the CPU keeps the socket and
 *    audio path alive with the screen off; it is released on stop.
 */
public class ListeningService extends Service {
    public static final String ACTION_START = "app.voxa.action.LISTEN_START";
    public static final String ACTION_STOP = "app.voxa.action.LISTEN_STOP";
    public static final String ACTION_WAKE = "app.voxa.action.WAKE";
    public static final String EXTRA_FRIEND_ID = "friendId";
    public static final String EXTRA_FRIEND_NAME = "fromName";
    public static final String EXTRA_SESS = "sess";
    private static final int NOTIF_ID = 4201;
    private static final int WAKE_NOTIF_ID = 4202;
    private static final String CHANNEL_ID = "voxa_listening";
    private static final String WAKE_CHANNEL_ID = "voxa_wake";

    private PowerManager.WakeLock wakeLock;
    private WifiManager.WifiLock wifiLock;

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (intent != null && ACTION_WAKE.equals(intent.getAction())) {
            // A friend is talking NOW (woken by a data-only FCM via
            // VoxaMessagingService). Go foreground with a HIGH
            // importance notification carrying a full-screen intent:
            // on a locked/asleep phone the system launches
            // MainActivity from it (the sanctioned incoming-call
            // pattern; needs the USE_FULL_SCREEN_INTENT permission,
            // and on Android 14+ the user enabling "full-screen
            // notifications" for Voxa). Once the activity is up, the
            // app's engines do the rest — this service's other job is
            // simply keeping the process alive while it happens.
            String name = intent.getStringExtra(EXTRA_FRIEND_NAME);
            if (name == null || name.isEmpty()) name = "A friend";
            startForeground(WAKE_NOTIF_ID, buildWakeNotification(name, intent.getStringExtra(EXTRA_FRIEND_ID)));
            acquireWakeLock();
            return START_STICKY;
        }
        startForeground(NOTIF_ID, buildNotification());
        acquireWakeLock();
        return START_STICKY;
    }

    private Notification buildWakeNotification(String fromName, String friendId) {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm != null) {
            NotificationChannel ch = new NotificationChannel(WAKE_CHANNEL_ID, "Incoming talk", NotificationManager.IMPORTANCE_HIGH);
            ch.setDescription("A friend is talking to you right now");
            ch.enableVibration(true);
            nm.createNotificationChannel(ch);
        }
        Intent open = new Intent(this, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        if (friendId != null) open.putExtra(EXTRA_FRIEND_ID, friendId);
        PendingIntent full = PendingIntent.getActivity(this, 7, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder b = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, WAKE_CHANNEL_ID)
                : new Notification.Builder(this);
        b.setContentTitle(fromName + " is talking")
                .setContentText("Voxa is connecting you live…")
                .setSmallIcon(android.R.drawable.stat_sys_speakerphone)
                .setContentIntent(full)
                .setFullScreenIntent(full, true)
                .setOngoing(true)
                .setAutoCancel(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) b.setChannelId(WAKE_CHANNEL_ID);
        return b.build();
    }

    private Notification buildNotification() {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm != null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "Listening", NotificationManager.IMPORTANCE_LOW);
            ch.setDescription("Shown while Voxa stays ready to receive talks in the background");
            ch.setSound(null, null);
            ch.enableVibration(false);
            nm.createNotificationChannel(ch);
        }
        Intent open = new Intent(this, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent openPi = PendingIntent.getActivity(this, 0, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Intent stop = new Intent(this, ListeningService.class);
        stop.setAction(ACTION_STOP);
        PendingIntent stopPi = PendingIntent.getService(this, 1, stop,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder b = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, CHANNEL_ID)
                : new Notification.Builder(this);
        b.setContentTitle("Voxa is listening")
                .setContentText("Friends can reach you live. Tap to open.")
                .setSmallIcon(android.R.drawable.stat_sys_speakerphone)
                .setContentIntent(openPi)
                .setOngoing(true)
                .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Stop", stopPi);
        return b.build();
    }

    private void acquireWakeLock() {
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "voxa:listening");
                wakeLock.setReferenceCounted(false);
                wakeLock.acquire(4 * 60 * 60 * 1000L); // safety cap: 4 h
            }
        } catch (Exception ignored) { /* the service still helps without it */ }
        // Wi-Fi lock alongside the CPU lock (1.7.1): a dozing Wi-Fi
        // radio delays the signaling socket and incoming packets
        // exactly like a sleeping CPU does.
        try {
            if (wifiLock == null || !wifiLock.isHeld()) {
                WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                if (wm != null) {
                    int mode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                            ? WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                            : WifiManager.WIFI_MODE_FULL_HIGH_PERF;
                    wifiLock = wm.createWifiLock(mode, "voxa:listening");
                    wifiLock.setReferenceCounted(false);
                    wifiLock.acquire();
                }
            }
        } catch (Exception ignored) { /* best-effort */ }
    }

    @Override
    public void onDestroy() {
        try { if (wakeLock != null && wakeLock.isHeld()) wakeLock.release(); } catch (Exception ignored) {}
        wakeLock = null;
        try { if (wifiLock != null && wifiLock.isHeld()) wifiLock.release(); } catch (Exception ignored) {}
        wifiLock = null;
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }
}
