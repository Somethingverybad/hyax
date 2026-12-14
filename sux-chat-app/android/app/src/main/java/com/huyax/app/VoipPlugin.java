package com.huyax.app;

import android.content.Context;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.json.JSONObject;

/**
 * Android-половина плагина Voip (та же JS-поверхность, что у iOS/CallKit).
 * Нативный экран входящего рисует CallNotifications; здесь — мост к JS:
 * «звонок принят из уведомления», «отклонён», «входящий, пока приложение
 * в фоне», плюс отложенная доставка, если JS ещё не загрузился.
 */
@CapacitorPlugin(name = "Voip")
public class VoipPlugin extends Plugin {

    private static VoipPlugin instance;
    private static JSONObject pendingCall;
    private static boolean pendingAnswered;

    @Override
    public void load() {
        instance = this;
    }

    @PluginMethod
    public void register(PluginCall call) {
        call.resolve();
    }

    @PluginMethod
    public void getPendingAnswer(PluginCall call) {
        JSObject ret = new JSObject();
        if (pendingCall != null) {
            ret.put("call", toJS(pendingCall));
            ret.put("answered", pendingAnswered);
            pendingCall = null;
        } else {
            ret.put("call", JSONObject.NULL);
            ret.put("answered", false);
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void reportOutgoingCall(PluginCall call) {
        call.resolve();
    }

    @PluginMethod
    public void reportConnected(PluginCall call) {
        call.resolve();
    }

    /**
     * Синхронизация каталога аудио-стикеров: файл скачивается во внутреннюю
     * память, под него заводится канал уведомления. Так новые звуки приходят
     * с сервера без пересборки приложения.
     */
    /**
     * Звуки уведомлений по требованию (LazySounds): весь каталог заранее
     * больше не нужен. Есть метод — сборка умеет; веб-часть по нему перестаёт
     * звать syncSounds (lib/notificationSounds). Один раз убирает накачанное.
     */
    @PluginMethod
    public void lazySounds(PluginCall call) {
        int freed = LazySounds.cleanupOnce(getContext());
        JSObject ret = new JSObject();
        ret.put("lazy", true);
        ret.put("freedKB", freed);
        call.resolve(ret);
    }

    @PluginMethod
    public void syncSounds(PluginCall call) {
        JSArray sounds = call.getArray("sounds");
        if (sounds == null) {
            call.resolve();
            return;
        }
        final List<JSONObject> items = new ArrayList<>();
        try {
            for (Object o : sounds.toList()) {
                if (o instanceof JSONObject) items.add((JSONObject) o);
                else if (o instanceof Map) items.add(new JSONObject((Map<?, ?>) o));
            }
        } catch (Exception ignored) {}

        new Thread(() -> {
            File dir = new File(getContext().getFilesDir(), "sounds");
            if (!dir.exists()) dir.mkdirs();
            for (JSONObject item : items) {
                String slug = item.optString("slug");
                String url = item.optString("url");
                String name = item.optString("name");
                if (slug.isEmpty() || url.isEmpty()) continue;
                File file = new File(dir, slug + ".mp3");
                if (!file.exists() || file.length() == 0) {
                    if (!download(url, file)) continue;
                }
                MessageChannels.ensureSoundChannel(getContext(), slug, name, file);
            }
        }).start();
        call.resolve();
    }

    private boolean download(String url, File target) {
        try (InputStream in = new URL(url).openStream();
             FileOutputStream out = new FileOutputStream(target)) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return true;
        } catch (Exception e) {
            target.delete();
            return false;
        }
    }

    /**
     * Громкая связь в разговоре.
     *
     * Звонки в приложении ведёт нативный WebRTC (NativeCallPlugin): он пишет
     * и играет через голосовой тракт (usage=VOICE_COMMUNICATION), поэтому
     * режим связи держим весь звонок, а переключаем только динамик. Раньше
     * здесь была логика звонков через WebView — «громкая» = MODE_NORMAL без
     * громкой связи, — и с нативным движком голос при любом положении кнопки
     * уходил в разговорный динамик: у человека с Android была «тишина».
     */
    @PluginMethod
    public void setSpeaker(PluginCall call) {
        boolean enabled = call.getBoolean("enabled", true);
        // auto — громкая ради видео: в наушниках и по Bluetooth её не включаем.
        boolean auto = call.getBoolean("auto", false);
        AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        if (am != null) {
            if (auto && enabled && headsetConnected(am)) {
                enabled = am.isSpeakerphoneOn();
            } else {
                am.setMode(AudioManager.MODE_IN_COMMUNICATION);
                am.setSpeakerphoneOn(enabled);
            }
        }
        JSObject ret = new JSObject();
        ret.put("enabled", enabled);
        call.resolve(ret);
    }

    /** Подключены проводные, USB или Bluetooth-наушники. */
    private static boolean headsetConnected(AudioManager am) {
        for (AudioDeviceInfo d : am.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
            switch (d.getType()) {
                case AudioDeviceInfo.TYPE_WIRED_HEADSET:
                case AudioDeviceInfo.TYPE_WIRED_HEADPHONES:
                case AudioDeviceInfo.TYPE_BLUETOOTH_SCO:
                case AudioDeviceInfo.TYPE_BLUETOOTH_A2DP:
                case 22: // TYPE_USB_HEADSET (API 26)
                case 26: // TYPE_BLE_HEADSET (API 31)
                    return true;
                default:
                    break;
            }
        }
        return false;
    }

    @PluginMethod
    public void endCall(PluginCall call) {
        CallNotifications.cancel(getContext());
        AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        if (am != null) {
            am.setSpeakerphoneOn(false);
            am.setMode(AudioManager.MODE_NORMAL);
        }
        call.resolve();
    }

    /** Из уведомления/активити: пользователь принял (answered) или звонок просто показан. */
    static void deliverCall(JSONObject call, boolean answered) {
        if (instance != null && instance.getBridge() != null) {
            instance.notifyListeners(answered ? "callAnswered" : "callIncoming", toJS(call), true);
        } else {
            pendingCall = call;
            pendingAnswered = answered;
        }
    }

    private static JSObject toJS(JSONObject o) {
        try {
            return JSObject.fromJSONObject(o);
        } catch (Exception e) {
            return new JSObject();
        }
    }

    static void deliverEnded(String callId) {
        deliverEnded(callId, false);
    }

    /** Завершение вызова: remote=true — пришёл пуш от сервера (например,
     *  ответили на другом устройстве), false — человек нажал «Отклонить». */
    static void deliverEnded(String callId, boolean remote) {
        if (pendingCall != null && callId != null && callId.equals(pendingCall.optString("callId"))) {
            pendingCall = null;
        }
        if (instance != null && instance.getBridge() != null) {
            JSObject data = new JSObject();
            data.put("callId", callId);
            data.put("remote", remote);
            instance.notifyListeners("callEnded", data, true);
        }
    }
}
