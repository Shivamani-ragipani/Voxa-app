package app.voxa;

import androidx.annotation.NonNull;
import android.content.Intent;
import android.os.Build;
import com.capacitorjs.plugins.pushnotifications.MessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;

/**
 * VoxaMessagingService — replaces Capacitor's push MessagingService
 * (declared in the manifest with tools:node="remove" on the plugin's
 * own service) so TALK WAKE data messages can be acted on natively
 * before anything else. It extends the plugin's service, so pokes,
 * social pushes and token refresh behave exactly as before via
 * super.
 *
 * A talk wake (data-only FCM, kind=talk, wake=1, high priority) means:
 * a friend is talking RIGHT NOW and this phone has no live
 * connection. The native answer is to start the wake foreground
 * service, which posts a full-screen-intent notification that
 * brings MainActivity up over the lock screen; once the app process
 * is alive, the JS engines reconnect signaling, the server
 * announces the still-live session (talk-live), the sender rebuilds
 * their connection (peer-online), and the voice plays — no tap.
 *
 * Stale wakes are dropped HERE, natively: a wake older than 15 s is
 * a talk that already ended (FCM can deliver late). The JS side
 * applies the same rule to anything that reaches it.
 */
public class VoxaMessagingService extends MessagingService {

    @Override
    public void onMessageReceived(@NonNull RemoteMessage remoteMessage) {
        Map<String, String> data = remoteMessage.getData();
        if (data != null && "talk".equals(data.get("kind")) && "1".equals(data.get("wake"))) {
            long ts = 0;
            try { ts = Long.parseLong(data.getOrDefault("ts", "0")); } catch (Exception ignored) {}
            long age = System.currentTimeMillis() - ts;
            if (ts > 0 && age > 15_000) {
                // Late delivery for a finished talk: do not wake the
                // phone for a voice that is no longer live.
                return;
            }
            Intent wake = new Intent(this, ListeningService.class);
            wake.setAction(ListeningService.ACTION_WAKE);
            wake.putExtra(ListeningService.EXTRA_FRIEND_ID, data.getOrDefault("friendId", ""));
            wake.putExtra(ListeningService.EXTRA_FRIEND_NAME, data.getOrDefault("fromName", "A friend"));
            wake.putExtra(ListeningService.EXTRA_SESS, data.getOrDefault("sess", ""));
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) startForegroundService(wake);
                else startService(wake);
            } catch (Exception ignored) {
                // Some OEM builds refuse even FCM-triggered starts;
                // fall through to the plugin path so the user at
                // least gets the standard notification behaviour.
                super.onMessageReceived(remoteMessage);
            }
            return; // the wake service posts the visible alert itself
        }
        super.onMessageReceived(remoteMessage);
    }
}
