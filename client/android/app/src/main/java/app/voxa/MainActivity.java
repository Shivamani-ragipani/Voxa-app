package app.voxa;

import android.os.Bundle;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Native audio routing for incoming voice (see AudioRoutePlugin).
        registerPlugin(AudioRoutePlugin.class);
        // Wi-Fi Direct bridge for Offline Mode (see WifiDirectPlugin).
        registerPlugin(WifiDirectPlugin.class);
        super.onCreate(savedInstanceState);
        // Incoming voice must be able to start the moment a friend's
        // track arrives — Android's WebView otherwise blocks audio
        // playback until a user gesture, which a walkie-talkie receiver
        // may never make (their phone can be sitting on the home screen).
        try {
            WebView webView = getBridge().getWebView();
            if (webView != null) webView.getSettings().setMediaPlaybackRequiresUserGesture(false);
        } catch (Exception ignored) {
            // Playback falls back to the in-app "tap to hear" prompt.
        }
    }
}
