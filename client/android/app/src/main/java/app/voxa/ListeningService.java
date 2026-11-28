package app.voxa;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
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
    private static final int NOTIF_ID = 4201;
    private static final String CHANNEL_ID = "voxa_listening";

    private PowerManager.WakeLock wakeLock;

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            stopSelf();
            return START_NOT_STICKY;
        }
        startForeground(NOTIF_ID, buildNotification());
        acquireWakeLock();
        return START_STICKY;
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
    }

    @Override
    public void onDestroy() {
        try { if (wakeLock != null && wakeLock.isHeld()) wakeLock.release(); } catch (Exception ignored) {}
        wakeLock = null;
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }
}
