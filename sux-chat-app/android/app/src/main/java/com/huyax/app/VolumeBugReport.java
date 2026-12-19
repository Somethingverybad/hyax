package com.huyax.app;

import android.app.ActivityManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Base64;
import android.util.DisplayMetrics;
import android.view.HapticFeedbackConstants;
import android.view.KeyEvent;
import android.webkit.WebView;
import android.widget.Toast;
import com.getcapacitor.Bridge;
import com.getcapacitor.JSObject;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Аварийная фоновая отправка баг-репорта комбинацией кнопок громкости «вверх → вниз».
 *
 * Работает на уровне Activity (MainActivity.dispatchKeyEvent), поэтому срабатывает
 * даже если WebView завис, замер на белом экране или не реагирует на касания —
 * без модальных окон:
 *   1) Даём короткую вибрацию и до 450 мс пробуем забрать самый свежий журнал
 *      из памяти страницы через window.__hyaxGrabLog().
 *   2) Если WebView не ответил — берём последний сохранённый снимок из WebDiagPlugin.
 *   3) Тихо отправляем отчёт + нативную диагностику Android в фоне и показываем короткий Toast.
 */
final class VolumeBugReport {

    private static final long COMBO_WINDOW_MS = 850L;
    private static final long COOLDOWN_MS = 3000L;
    private static final long JS_PROBE_TIMEOUT_MS = 450L;
    private static final String[] ORIGINS = {
        "https://huyax.e-tree.su",
        "https://hyax.ru",
        "https://cdn.hyax.ru",
    };

    private static long lastVolUpAt = 0L;
    private static volatile long lastTriggerAt = 0L;
    private static final AtomicBoolean SENDING = new AtomicBoolean(false);
    private static final Handler MAIN = new Handler(Looper.getMainLooper());

    private VolumeBugReport() {}

    static void reset() {
        lastVolUpAt = 0L;
    }

    static void onKeyEvent(MainActivity activity, KeyEvent event) {
        if (activity == null || event == null) return;
        if (event.getAction() != KeyEvent.ACTION_DOWN || event.getRepeatCount() > 0) return;

        int code = event.getKeyCode();
        long now = SystemClock.uptimeMillis();
        if (code == KeyEvent.KEYCODE_VOLUME_UP) {
            lastVolUpAt = now;
            return;
        }
        if (code == KeyEvent.KEYCODE_VOLUME_DOWN) {
            boolean hit = lastVolUpAt > 0L && (now - lastVolUpAt) <= COMBO_WINDOW_MS;
            lastVolUpAt = 0L;
            if (hit && (now - lastTriggerAt) >= COOLDOWN_MS && SENDING.compareAndSet(false, true)) {
                lastTriggerAt = now;
                trigger(activity);
            }
            return;
        }
        lastVolUpAt = 0L;
    }

    private static void trigger(MainActivity activity) {
        if (activity.isFinishing() || activity.isDestroyed()) {
            SENDING.set(false);
            return;
        }
        try {
            activity.getWindow().getDecorView().performHapticFeedback(HapticFeedbackConstants.LONG_PRESS);
        } catch (Exception ignored) {}

        final Context app = activity.getApplicationContext();
        Bridge bridge = activity.getBridge();
        WebView web = bridge != null ? bridge.getWebView() : null;
        final String currentUrl = web != null ? web.getUrl() : null;
        if (web == null) {
            sendInBackground(app, null, null, null, null, true, null);
            return;
        }

        final AtomicBoolean done = new AtomicBoolean(false);
        final Runnable timeout = () -> {
            if (done.compareAndSet(false, true)) {
                sendInBackground(app, null, null, null, null, true, currentUrl);
            }
        };
        MAIN.postDelayed(timeout, JS_PROBE_TIMEOUT_MS);

        try {
            web.evaluateJavascript(
                "window.__hyaxGrabLog ? window.__hyaxGrabLog() : ''",
                value -> {
                    if (!done.compareAndSet(false, true)) return;
                    MAIN.removeCallbacks(timeout);
                    String raw = "";
                    if (value != null && !"null".equals(value) && !"undefined".equals(value)) {
                        try {
                            raw = new JSONObject("{\"v\":" + value + "}").optString("v", "");
                        } catch (Exception ignored) {}
                    }
                    String liveLog = null;
                    String liveRoute = null;
                    String liveVer = null;
                    String liveBuild = null;
                    if (!raw.isEmpty()) {
                        try {
                            JSONObject obj = new JSONObject(raw);
                            liveLog = obj.optString("log", null);
                            liveRoute = obj.optString("route", null);
                            liveVer = obj.optString("appVersion", null);
                            liveBuild = obj.optString("appBuild", null);
                        } catch (Exception ignored) {}
                    }
                    sendInBackground(app, liveLog, liveRoute, liveVer, liveBuild, false, currentUrl);
                }
            );
        } catch (Exception ignored) {
            if (done.compareAndSet(false, true)) {
                MAIN.removeCallbacks(timeout);
                sendInBackground(app, null, null, null, null, true, currentUrl);
            }
        }
    }

    private static void sendInBackground(
        Context app,
        String liveLog,
        String liveRoute,
        String liveVer,
        String liveBuild,
        boolean webUnresponsive,
        String currentUrl
    ) {
        new Thread(() -> {
            try {
                String err = upload(app, liveLog, liveRoute, liveVer, liveBuild, webUnresponsive, currentUrl);
                if (err == null) {
                    showToast(app, NativeLang.str(app, R.string.bug_report_sent), Toast.LENGTH_SHORT);
                } else {
                    showToast(app, NativeLang.str(app, R.string.bug_report_failed) + ": " + err, Toast.LENGTH_SHORT);
                }
            } finally {
                lastTriggerAt = SystemClock.uptimeMillis();
                SENDING.set(false);
            }
        }, "hyax-vol-bugreport").start();
    }

    private static void showToast(Context app, String text, int duration) {
        MAIN.post(() -> Toast.makeText(app, text, duration).show());
    }

    private static String upload(
        Context app,
        String liveLog,
        String liveRoute,
        String liveVer,
        String liveBuild,
        boolean webUnresponsive,
        String currentUrl
    ) {
        try {
            SharedPreferences snap = WebDiagPlugin.snapshotPrefs(app);
            String access = snap.getString("accessToken", "");
            String refresh = snap.getString("refreshToken", "");
            String jsVersion = (liveVer != null && !liveVer.isEmpty()) ? liveVer : snap.getString("appVersion", "");
            String jsBuild = (liveBuild != null && !liveBuild.isEmpty()) ? liveBuild : snap.getString("appBuild", "");
            String route = (liveRoute != null && !liveRoute.isEmpty()) ? liveRoute : snap.getString("route", "");
            long snapAt = snap.getLong("updatedAt", 0L);

            String nativeVersion = "?";
            String nativeBuild = "?";
            try {
                PackageInfo pi = app.getPackageManager().getPackageInfo(app.getPackageName(), 0);
                if (pi.versionName != null) nativeVersion = pi.versionName;
                long vc = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? pi.getLongVersionCode() : pi.versionCode;
                nativeBuild = String.valueOf(vc);
            } catch (Exception ignored) {}

            String appVersion = !jsVersion.isEmpty() ? jsVersion : nativeVersion;
            String appBuild = !jsBuild.isEmpty() ? jsBuild : nativeBuild;

            StringBuilder logBuf = new StringBuilder();
            if (liveLog != null && !liveLog.isEmpty()) {
                logBuf.append("=== журнал страницы (живой) ===\n");
                logBuf.append(liveLog);
                if (!liveLog.endsWith("\n")) logBuf.append('\n');
                logBuf.append('\n');
            } else {
                String savedLog = WebDiagPlugin.readSnapshotLog(app);
                if (!savedLog.isEmpty()) {
                    logBuf.append("=== журнал страницы (последний сохранённый) ===\n");
                    logBuf.append(savedLog);
                    if (!savedLog.endsWith("\n")) logBuf.append('\n');
                    logBuf.append('\n');
                }
            }
            logBuf.append("=== нативная диагностика Android (кнопки громкости ↑↓, фон) ===\n");
            logBuf.append("time=").append(isoNow()).append('\n');
            logBuf.append("webUnresponsive=").append(webUnresponsive).append('\n');
            if (currentUrl != null) logBuf.append("webUrl=").append(currentUrl).append('\n');
            if (!route.isEmpty()) logBuf.append("lastRoute=").append(route).append('\n');
            if (snapAt > 0L) logBuf.append("snapshotAgeSec=").append(Math.max(0L, (System.currentTimeMillis() - snapAt) / 1000L)).append('\n');
            logBuf.append("device=").append(Build.MANUFACTURER).append(' ').append(Build.MODEL)
                .append(" (Android ").append(Build.VERSION.RELEASE).append(", SDK ").append(Build.VERSION.SDK_INT).append(")\n");
            try {
                ActivityManager am = (ActivityManager) app.getSystemService(Context.ACTIVITY_SERVICE);
                if (am != null) {
                    ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
                    am.getMemoryInfo(mi);
                    logBuf.append("availMB=").append(mi.availMem / 1048576L)
                        .append(" totalMB=").append(mi.totalMem / 1048576L)
                        .append(" lowMemory=").append(mi.lowMemory).append('\n');
                }
            } catch (Exception ignored) {}
            JSONArray diagItems = WebDiagPlugin.peekItems(app);
            if (diagItems.length() > 0) logBuf.append("webdiag=").append(diagItems).append('\n');
            JSObject lastExit = WebDiagPlugin.lastExit(app);
            if (lastExit != null) logBuf.append("lastExit=").append(lastExit).append('\n');

            String description = webUnresponsive
                ? "Отчёт по кнопкам громкости (↑↓): экран WYX не отвечал (фоновая отправка Android)"
                : "Отчёт по кнопкам громкости (↑↓): фоновая отправка Android";

            DisplayMetrics dm = app.getResources().getDisplayMetrics();
            JSONObject meta = new JSONObject();
            meta.put("platform", "android");
            meta.put("via", "volume-combo-silent");
            meta.put("hotkey", true);
            meta.put("web_unresponsive", webUnresponsive);
            meta.put("app_version", appVersion);
            meta.put("app_build", appBuild);
            meta.put("native_build", nativeBuild);
            meta.put("device", Build.MANUFACTURER + " " + Build.MODEL + " (Android " + Build.VERSION.RELEASE + ")");
            meta.put("screen", dm.widthPixels + "×" + dm.heightPixels + " @" + dm.density);
            if (!route.isEmpty()) meta.put("route", route);
            if (currentUrl != null) meta.put("web_url", currentUrl);

            boolean needRefresh = (access.isEmpty() || isJwtExpired(access)) && !refresh.isEmpty();
            String lastErr = "network";
            for (String origin : ORIGINS) {
                try {
                    if (needRefresh) {
                        String fresh = refreshAccessToken(origin, refresh);
                        if (fresh != null && !fresh.isEmpty()) {
                            access = fresh;
                            needRefresh = false;
                            WebDiagPlugin.saveRefreshedAccessToken(app, fresh);
                        }
                    }
                    int code = postMultipart(origin + "/api/bugreports/", access, description, logBuf.toString(), meta.toString());
                    if (code >= 200 && code < 300) return null;
                    lastErr = "HTTP " + code;
                    if (code >= 400 && code < 500 && code != 408 && code != 429) break;
                } catch (Exception e) {
                    lastErr = e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName();
                }
            }
            return lastErr;
        } catch (Exception e) {
            return e.getMessage() != null ? e.getMessage() : "error";
        }
    }

    private static boolean isJwtExpired(String jwt) {
        try {
            String[] parts = jwt.split("\\.");
            if (parts.length < 2) return true;
            byte[] decoded = Base64.decode(parts[1], Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
            JSONObject payload = new JSONObject(new String(decoded, StandardCharsets.UTF_8));
            long exp = payload.optLong("exp", 0L) * 1000L;
            return exp <= System.currentTimeMillis() + 30_000L;
        } catch (Exception ignored) {
            return true;
        }
    }

    private static String refreshAccessToken(String origin, String refresh) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(origin + "/api/token/refresh/").openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(8000);
            conn.setReadTimeout(12000);
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json");
            byte[] body = new JSONObject().put("refresh", refresh).toString().getBytes(StandardCharsets.UTF_8);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(body);
            }
            if (conn.getResponseCode() != 200) return null;
            String resp = readStream(conn.getInputStream());
            return new JSONObject(resp).optString("access", null);
        } catch (Exception ignored) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static int postMultipart(String endpoint, String token, String description, String log, String metaJson) throws Exception {
        String boundary = "----WyxNativeBug" + UUID.randomUUID().toString().replace("-", "");
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        writeField(body, boundary, "description", description);
        writeField(body, boundary, "log", log);
        writeField(body, boundary, "meta", metaJson);
        body.write(("--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));
        byte[] payload = body.toByteArray();

        HttpURLConnection conn = (HttpURLConnection) new URL(endpoint).openConnection();
        try {
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(25000);
            conn.setDoOutput(true);
            conn.setFixedLengthStreamingMode(payload.length);
            conn.setRequestProperty("Content-Type", "multipart/form-data; boundary=" + boundary);
            if (token != null && !token.isEmpty()) {
                conn.setRequestProperty("Authorization", "Bearer " + token);
            }
            try (OutputStream os = conn.getOutputStream()) {
                os.write(payload);
            }
            return conn.getResponseCode();
        } finally {
            conn.disconnect();
        }
    }

    private static void writeField(ByteArrayOutputStream out, String boundary, String name, String value) throws Exception {
        String header = "--" + boundary + "\r\n"
            + "Content-Disposition: form-data; name=\"" + name + "\"\r\n"
            + "Content-Type: text/plain; charset=utf-8\r\n\r\n";
        out.write(header.getBytes(StandardCharsets.UTF_8));
        out.write((value != null ? value : "").getBytes(StandardCharsets.UTF_8));
        out.write("\r\n".getBytes(StandardCharsets.UTF_8));
    }

    private static String readStream(InputStream is) throws Exception {
        if (is == null) return "";
        StringBuilder sb = new StringBuilder();
        try (BufferedReader br = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8))) {
            String line;
            while ((line = br.readLine()) != null) sb.append(line);
        }
        return sb.toString();
    }

    private static String isoNow() {
        SimpleDateFormat fmt = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        fmt.setTimeZone(TimeZone.getTimeZone("UTC"));
        return fmt.format(new Date());
    }
}
