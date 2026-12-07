package app.voxa;

import android.Manifest;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.net.wifi.p2p.WifiP2pConfig;
import android.net.wifi.p2p.WifiP2pDevice;
import android.net.wifi.p2p.WifiP2pDeviceList;
import android.net.wifi.p2p.WifiP2pInfo;
import android.net.wifi.p2p.WifiP2pManager;
import android.os.Build;
import android.os.Looper;
import androidx.core.app.ActivityCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * WifiDirect — native bridge for Voxa Offline Mode (1.8.0).
 *
 * WebView JavaScript cannot reach Android's Wi-Fi Direct APIs, so
 * this plugin owns them: peer discovery (WifiP2pManager), group
 * formation, and the plain TCP line sockets that carry signaling
 * inside the group. The group-owner phone runs a tiny socket
 * server on LOCAL_PORT; the other phone connects to the group
 * owner's address (conventionally 192.168.49.1). Lines are single
 * JSON messages, exactly the signaling shapes the app already
 * uses — the local signaling hub in JS does the rest.
 *
 * Routing note: the group-owner address sits on the Wi-Fi Direct
 * interface's own subnet, so Android's routing table sends this
 * traffic over the Direct link directly — no process-wide network
 * binding is needed for a directly-attached subnet, and mobile
 * data cannot steal it.
 *
 * Permissions: discovery needs NEARBY_WIFI_DEVICES on Android 13+
 * and ACCESS_FINE_LOCATION on older versions (an Android rule for
 * Wi-Fi Direct, explained in the app UI). requestPermissions asks
 * for the right set for the device.
 */
@CapacitorPlugin(name = "WifiDirect")
public class WifiDirectPlugin extends Plugin {

    static final int LOCAL_PORT = 47777;

    private WifiP2pManager manager;
    private WifiP2pManager.Channel channel;
    private BroadcastReceiver receiver;
    private boolean discovering = false;

    private ServerSocket serverSocket;
    private Thread serverThread;
    private final Map<String, Conn> conns = new ConcurrentHashMap<>();
    private final AtomicInteger connSeq = new AtomicInteger(0);

    private static class Conn {
        final String id;
        final Socket socket;
        final BufferedWriter out;
        volatile boolean open = true;
        Conn(String id, Socket socket) throws Exception {
            this.id = id;
            this.socket = socket;
            this.out = new BufferedWriter(new OutputStreamWriter(socket.getOutputStream(), StandardCharsets.UTF_8));
        }
        synchronized void send(String line) throws Exception {
            out.write(line);
            out.write("\n");
            out.flush();
        }
    }

    private void ensureManager() {
        if (manager != null) return;
        manager = (WifiP2pManager) getContext().getSystemService(Context.WIFI_P2P_SERVICE);
        if (manager != null) {
            channel = manager.initialize(getContext(), Looper.getMainLooper(), null);
        }
    }

    @PluginMethod
    public void requestPermissions(PluginCall call) {
        try {
            List<String> perms = new ArrayList<>();
            if (Build.VERSION.SDK_INT >= 33) perms.add("android.permission.NEARBY_WIFI_DEVICES");
            else perms.add(Manifest.permission.ACCESS_FINE_LOCATION);
            perms.add(Manifest.permission.ACCESS_WIFI_STATE);
            perms.add(Manifest.permission.CHANGE_WIFI_STATE);
            List<String> missing = new ArrayList<>();
            for (String p : perms) {
                if (ActivityCompat.checkSelfPermission(getContext(), p) != PackageManager.PERMISSION_GRANTED) missing.add(p);
            }
            if (!missing.isEmpty() && getActivity() != null) {
                ActivityCompat.requestPermissions(getActivity(), missing.toArray(new String[0]), 4777);
            }
            JSObject out = new JSObject();
            out.put("requested", missing.size());
            call.resolve(out);
        } catch (Exception e) {
            call.reject("permissions failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void startDiscovery(PluginCall call) {
        ensureManager();
        if (manager == null || channel == null) { call.reject("Wi-Fi Direct is not available on this device"); return; }
        registerReceiver();
        manager.discoverPeers(channel, new WifiP2pManager.ActionListener() {
            @Override public void onSuccess() { discovering = true; call.resolve(); }
            @Override public void onFailure(int reason) { call.reject("discovery failed: " + reason); }
        });
    }

    @PluginMethod
    public void stopDiscovery(PluginCall call) {
        try {
            if (manager != null && channel != null) manager.stopPeerDiscovery(channel, null);
        } catch (Exception ignored) {}
        discovering = false;
        unregisterReceiver();
        call.resolve();
    }

    @PluginMethod
    public void connect(PluginCall call) {
        ensureManager();
        String address = call.getString("address");
        if (manager == null || channel == null || address == null) { call.reject("connect needs a peer address"); return; }
        WifiP2pConfig cfg = new WifiP2pConfig();
        cfg.deviceAddress = address;
        // Deterministic hosting: the phone that taps "connect"
        // asks to be group owner (intent 15 = strongest), so the
        // person who started the connection hosts the local
        // signaling. Predictable for users and for the app.
        cfg.groupOwnerIntent = 15;
        manager.connect(channel, cfg, new WifiP2pManager.ActionListener() {
            @Override public void onSuccess() { call.resolve(); }
            @Override public void onFailure(int reason) { call.reject("connect failed: " + reason); }
        });
    }

    @PluginMethod
    public void disconnect(PluginCall call) {
        stopSocketsInternal();
        try {
            if (manager != null && channel != null) manager.removeGroup(channel, null);
        } catch (Exception ignored) {}
        call.resolve();
    }

    /** Group owner side: listen for signaling sockets. */
    @PluginMethod
    public void startServer(PluginCall call) {
        if (serverSocket != null && !serverSocket.isClosed()) { call.resolve(); return; }
        serverThread = new Thread(() -> {
            try {
                serverSocket = new ServerSocket(LOCAL_PORT);
                while (!serverSocket.isClosed()) {
                    Socket s = serverSocket.accept();
                    String id = "c" + connSeq.incrementAndGet();
                    registerConn(id, s);
                }
            } catch (Exception ignored) { /* closed on stop */ }
        }, "voxa-p2p-server");
        serverThread.start();
        call.resolve();
    }

    /** Non-owner side: connect to the group owner's signaling server. */
    @PluginMethod
    public void connectToServer(PluginCall call) {
        String host = call.getString("host");
        if (host == null || host.isEmpty()) { call.reject("connectToServer needs a host"); return; }
        new Thread(() -> {
            try {
                Socket s = new Socket();
                s.connect(new InetSocketAddress(host, LOCAL_PORT), 8_000);
                registerConn("owner", s);
                call.resolve();
            } catch (Exception e) {
                call.reject("socket connect failed: " + e.getMessage());
            }
        }, "voxa-p2p-client").start();
    }

    @PluginMethod
    public void sendLine(PluginCall call) {
        String connId = call.getString("connId");
        String line = call.getString("line");
        Conn c = connId != null ? conns.get(connId) : null;
        if (c == null || line == null) { call.reject("no such connection"); return; }
        new Thread(() -> {
            try { c.send(line); call.resolve(); }
            catch (Exception e) { call.reject("send failed: " + e.getMessage()); }
        }, "voxa-p2p-send").start();
    }

    @PluginMethod
    public void stopSockets(PluginCall call) {
        stopSocketsInternal();
        call.resolve();
    }

    private void registerConn(String id, Socket s) {
        try {
            Conn c = new Conn(id, s);
            conns.put(id, c);
            JSObject ev = new JSObject();
            ev.put("connId", id);
            notifyListeners("socketOpen", ev);
            new Thread(() -> readLoop(c), "voxa-p2p-read-" + id).start();
        } catch (Exception e) {
            try { s.close(); } catch (Exception ignored) {}
        }
    }

    private void readLoop(Conn c) {
        try {
            BufferedReader in = new BufferedReader(new InputStreamReader(c.socket.getInputStream(), StandardCharsets.UTF_8));
            String line;
            while (c.open && (line = in.readLine()) != null) {
                JSObject ev = new JSObject();
                ev.put("connId", c.id);
                ev.put("line", line);
                notifyListeners("lineReceived", ev);
            }
        } catch (Exception ignored) { /* closed below */ }
        c.open = false;
        conns.remove(c.id);
        JSObject ev = new JSObject();
        ev.put("connId", c.id);
        notifyListeners("socketClosed", ev);
        try { c.socket.close(); } catch (Exception ignored) {}
    }

    private void stopSocketsInternal() {
        for (Conn c : conns.values()) {
            c.open = false;
            try { c.socket.close(); } catch (Exception ignored) {}
        }
        conns.clear();
        try { if (serverSocket != null) serverSocket.close(); } catch (Exception ignored) {}
        serverSocket = null;
    }

    private void registerReceiver() {
        if (receiver != null) return;
        receiver = new BroadcastReceiver() {
            @Override public void onReceive(Context ctx, Intent intent) {
                String action = intent.getAction();
                if (manager == null) return;
                if (WifiP2pManager.WIFI_P2P_PEERS_CHANGED_ACTION.equals(action)) {
                    manager.requestPeers(channel, (WifiP2pDeviceList list) -> {
                        StringBuilder sb = new StringBuilder("[");
                        boolean first = true;
                        for (WifiP2pDevice d : list.getDeviceList()) {
                            if (!first) sb.append(",");
                            first = false;
                            sb.append("{\"name\":\"").append(escape(d.deviceName)).append("\",\"address\":\"").append(d.deviceAddress).append("\",\"status\":").append(d.status).append("}");
                        }
                        sb.append("]");
                        JSObject ev = new JSObject();
                        ev.put("peersJson", sb.toString());
                        notifyListeners("peersChanged", ev);
                    });
                } else if (WifiP2pManager.WIFI_P2P_CONNECTION_CHANGED_ACTION.equals(action)) {
                    manager.requestConnectionInfo(channel, (WifiP2pInfo info) -> {
                        JSObject ev = new JSObject();
                        ev.put("groupFormed", info.groupFormed);
                        ev.put("isGroupOwner", info.isGroupOwner);
                        ev.put("ownerAddress", info.groupOwnerAddress != null ? info.groupOwnerAddress.getHostAddress() : "");
                        notifyListeners("connectionChanged", ev);
                    });
                }
            }
        };
        IntentFilter filter = new IntentFilter();
        filter.addAction(WifiP2pManager.WIFI_P2P_PEERS_CHANGED_ACTION);
        filter.addAction(WifiP2pManager.WIFI_P2P_CONNECTION_CHANGED_ACTION);
        filter.addAction(WifiP2pManager.WIFI_P2P_STATE_CHANGED_ACTION);
        try { getContext().registerReceiver(receiver, filter); } catch (Exception ignored) {}
    }

    private void unregisterReceiver() {
        if (receiver == null) return;
        try { getContext().unregisterReceiver(receiver); } catch (Exception ignored) {}
        receiver = null;
    }

    private static String escape(String s) {
        if (s == null) return "";
        return s.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", " ");
    }

    @Override
    public void handleOnDestroy() {
        stopSocketsInternal();
        unregisterReceiver();
        super.handleOnDestroy();
    }
}
