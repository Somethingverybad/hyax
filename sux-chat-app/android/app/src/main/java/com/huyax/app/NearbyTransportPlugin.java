package com.huyax.app;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONObject;

import java.net.DatagramPacket;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.MulticastSocket;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

@CapacitorPlugin(name = "NearbyTransport")
public class NearbyTransportPlugin extends Plugin {

    private static final int DISCOVERY_PORT = 41234;
    private static final String MULTICAST_GROUP = "239.255.42.99";

    private volatile boolean running = false;
    private MulticastSocket socket;
    private Thread rxThread;
    private ScheduledExecutorService txScheduler;
    private String localPeerId = "";

    @PluginMethod
    public void startDiscovery(PluginCall call) {
        String peerId = call.getString("peerId", "android_" + System.currentTimeMillis());
        String name = call.getString("name", android.os.Build.MODEL);
        stopInternal();
        localPeerId = peerId;
        running = true;

        rxThread = new Thread(() -> {
            try {
                MulticastSocket s = new MulticastSocket(null);
                s.setReuseAddress(true);
                s.setBroadcast(true);
                s.bind(new InetSocketAddress(DISCOVERY_PORT));
                try {
                    s.joinGroup(InetAddress.getByName(MULTICAST_GROUP));
                } catch (Exception ignored) {}
                socket = s;

                byte[] buf = new byte[4096];
                while (running && !s.isClosed()) {
                    DatagramPacket pkt = new DatagramPacket(buf, buf.length);
                    s.receive(pkt);
                    String raw = new String(pkt.getData(), 0, pkt.getLength(), StandardCharsets.UTF_8);
                    try {
                        JSONObject obj = new JSONObject(raw);
                        String remoteId = obj.optString("peerId", "");
                        if (remoteId.isEmpty() || remoteId.equals(localPeerId)) continue;
                        JSObject peer = new JSObject();
                        peer.put("id", remoteId);
                        peer.put("name", obj.optString("name", "Устройство"));
                        peer.put("platform", obj.optString("platform", "android"));
                        JSObject caps = new JSObject();
                        caps.put("wifi", true);
                        caps.put("ble", false);
                        caps.put("p2p", false);
                        peer.put("capabilities", caps);
                        peer.put("activeTransport", "wifi");
                        peer.put("lastSeen", System.currentTimeMillis());
                        peer.put("connected", false);
                        String wsUrl = obj.optString("wsUrl", "");
                        if (!wsUrl.isEmpty()) {
                            peer.put("wsUrl", wsUrl);
                        }
                        notifyListeners("peerFound", peer);
                    } catch (Exception ignored) {}
                }
            } catch (Exception ignored) {}
        }, "NearbyUdpRx");
        rxThread.start();

        txScheduler = Executors.newSingleThreadScheduledExecutor();
        txScheduler.scheduleAtFixedRate(() -> {
            if (!running || socket == null || socket.isClosed()) return;
            try {
                JSONObject beacon = new JSONObject();
                beacon.put("type", "hello");
                beacon.put("peerId", peerId);
                beacon.put("name", name);
                beacon.put("platform", "android");
                JSONObject caps = new JSONObject();
                caps.put("wifi", true);
                caps.put("ble", false);
                caps.put("p2p", false);
                beacon.put("capabilities", caps);
                byte[] bytes = beacon.toString().getBytes(StandardCharsets.UTF_8);
                for (String target : new String[]{MULTICAST_GROUP, "255.255.255.255"}) {
                    try {
                        DatagramPacket pkt = new DatagramPacket(bytes, bytes.length, InetAddress.getByName(target), DISCOVERY_PORT);
                        socket.send(pkt);
                    } catch (Exception ignored) {}
                }
            } catch (Exception ignored) {}
        }, 0, 2500, TimeUnit.MILLISECONDS);

        call.resolve();
    }

    @PluginMethod
    public void stopDiscovery(PluginCall call) {
        stopInternal();
        call.resolve();
    }

    @PluginMethod
    public void sendPacket(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("transport", "wifi");
        call.resolve(ret);
    }

    private void stopInternal() {
        running = false;
        if (txScheduler != null) {
            txScheduler.shutdownNow();
            txScheduler = null;
        }
        if (socket != null) {
            try {
                socket.close();
            } catch (Exception ignored) {}
            socket = null;
        }
        if (rxThread != null) {
            rxThread.interrupt();
            rxThread = null;
        }
    }

    @Override
    protected void handleOnDestroy() {
        stopInternal();
        super.handleOnDestroy();
    }
}
