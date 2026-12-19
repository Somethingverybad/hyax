package com.huyax.app;

import android.app.ActivityManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.text.InputType;
import android.util.Base64;
import android.util.DisplayMetrics;
import android.view.Gravity;
import android.view.HapticFeedbackConstants;
import android.view.KeyEvent;
import android.view.ViewGroup;
import android.webkit.WebView;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.Toast;
import androidx.appcompat.app.AlertDialog;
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
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Аварийная отправка баг-репорта комбинацией кнопок громкости «вверх → вниз».
 *
 * Работает на уровне Activity (MainActivity.dispatchKeyEvent), поэтому срабатывает
 * даже если WebView завис, замер на белом экране или не реагирует на касания:
 *   1) Сначала пробуем разбудить страницу (window.__hyaxReport('volume') с таймаутом 1.2 с):
 *      если она жива — откроется обычное окно с самым свежим журналом из памяти.
 *   2) Если страница не ответила или её окно уже открыто (например, зависли касания) —
 *      показываем нативный AlertDialog с полем комментария, кнопкой «Отправить»
 *      (шлёт сохранённый снимок журнала + нативную диагностику прямо из Java)
 *      и кнопкой «Перезагрузить» (возвращает WebView на корень https://localhost/).
 */
final class VolumeBugReport {

    private static final long COMBO_WINDOW_MS = 750L;
    private static final long COOLDOWN_MS = 2000L;
    private static final long JS_PROBE_TIMEOUT_MS = 1200L;
    private static final String[] ORIGINS = {
        "https://huyax.e-tree.su",
        "https://hyax.ru",
        "https://cdn.hyax.ru",
    };

    private static long lastVolUpAt = 0L;
    private static long lastTriggerAt = 0L;
    private static boolean dialogShowing = false;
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
            if (hit && !dialogShowing && (now - lastTriggerAt) >= COOLDOWN_MS) {
                lastTriggerAt = now;
                trigger(activity);
            }
            return;
        }
        lastVolUpAt = 0L;
    }

    private static void trigger(MainActivity activity) {
        if (activity.isFinishing() || activity.isDestroyed()) return;
        try {
            activity.getWindow().getDecorView().performHapticFeedback(HapticFeedbackConstants.LONG_PRESS);
        } catch (Exception ignored) {}

        Bridge bridge = activity.getBridge();
        WebView web = bridge != null ? bridge.getWebView() : null;
        if (web == null) {
            showNativeDialog(activity, true);
            return;
        }

        final AtomicBoolean done = new AtomicBoolean(false);
        final Runnable timeout = () -> {
            if (done.compareAndSet(false, true)) {
                showNativeDialog(activity, true);
            }
        };
        MAIN.postDelayed(timeout, JS_PROBE_TIMEOUT_MS);

        try {
            web.evaluateJavascript(
                "window.__hyaxReport ? window.__hyaxReport('volume') : 'none'",
                value -> {
                    if (!done.compareAndSet(false, true)) return;
                    MAIN.removeCallbacks(timeout);
                    if ("\"ok\"".equals(value)) return;
                    boolean unresponsive = !"\"open\"".equals(value);
                    showNativeDialog(activity, unresponsive);
                }
            );
        } catch (Exception ignored) {
            if (done.compareAndSet(false, true)) {
                MAIN.removeCallbacks(timeout);
                showNativeDialog(activity, true);
            }
        }
    }

    private static void showNativeDialog(MainActivity activity, boolean webUnresponsive) {
        MAIN.post(() -> {
            if (dialogShowing || activity.isFinishing() || activity.isDestroyed()) return;
            dialogShowing = true;

            Context lctx = NativeLang.context(activity);
            int dp = Math.round(activity.getResources().getDisplayMetrics().density);

            EditText input = new EditText(activity);
            input.setHint(lctx.getString(R.string.bug_report_placeholder));
            input.setInputType(
                InputType.TYPE_CLASS_TEXT
                    | InputType.TYPE_TEXT_FLAG_MULTI_LINE
                    | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
            );
            input.setMinLines(3);
            input.setMaxLines(6);
            input.setGravity(Gravity.TOP | Gravity.START);

            FrameLayout box = new FrameLayout(activity);
            box.setPadding(20 * dp, 10 * dp, 20 * dp, 4 * dp);
            box.addView(input, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ));

            String hint = lctx.getString(
                webUnresponsive ? R.string.bug_report_hint_frozen : R.string.bug_report_hint_native
            );

            Bridge bridge = activity.getBridge();
            WebView web = bridge != null ? bridge.getWebView() : null;
            String currentUrl = web != null ? web.getUrl() : null;

            AlertDialog dlg = new AlertDialog.Builder(activity)
                .setTitle(lctx.getString(R.string.bug_report_title))
                .setMessage(hint)
                .setView(box)
                .setPositiveButton(lctx.getString(R.string.bug_report_send), (d, w) -> {
                    String comment = input.getText() != null ? input.getText().toString().trim() : "";
                    sendInBackground(activity.getApplicationContext(), comment, webUnresponsive, currentUrl);
                })
                .setNeutralButton(lctx.getString(R.string.bug_report_reload), (d, w) -> reloadWebView(activity))
                .setNegativeButton(lctx.getString(R.string.bug_report_cancel), null)
                .setOnDismissListener(d -> {
                    dialogShowing = false;
                    lastTriggerAt = SystemClock.uptimeMillis();
                })
                .create();
            dlg.show();
        });
    }

    private static void reloadWebView(MainActivity activity) {
        Bridge bridge = activity.getBridge();
        WebView web = bridge != null ? bridge.getWebView() : null;
        if (web == null) {
            activity.recreate();
            return;
        }
        String root = "https://localhost/";
        try {
            String cur = web.getUrl();
            if (cur != null && !cur.isEmpty()) {
                URI u = URI.create(cur);
                if (u.getScheme() != null && u.getHost() != null) {
                    root = u.getScheme() + "://" + u.getHost() + (u.getPort() > 0 ? ":" + u.getPort() : "") + "/";
                }
            }
        } catch (Exception ignored) {}
        web.stopLoading();
        web.loadUrl(root);
    }

    private static void sendInBackground(Context app, String comment, boolean webUnresponsive, String currentUrl) {
        showToast(app, NativeLang.str(app, R.string.bug_report_sending), Toast.LENGTH_SHORT);
        new Thread(() -> {
            String err = upload(app, comment, webUnresponsive, currentUrl);
            if (err == null) {
                showToast(app, NativeLang.str(app, R.string.bug_report_sent), Toast.LENGTH_LONG);
            } else {
                showToast(app, NativeLang.str(app, R.string.bug_report_failed) + ": " + err, Toast.LENGTH_LONG);
            }
        }, "hyax-vol-bugreport").start();
    }

    private static void showToast(Context app, String text, int duration) {
        MAIN.post(() -> Toast.makeText(app, text, duration).show());
    }

    private static String upload(Context app, String comment, boolean webUnresponsive, String currentUrl) {
        try {
            SharedPreferences snap = WebDiagPlugin.snapshotPrefs(app);
            String access = snap.getString("accessToken", "");
            String refresh = snap.getString("refreshToken", "");
            String jsVersion = snap.getString("appVersion", "");
            String jsBuild = snap.getString("appBuild", "");
            String route = snap.getString("route", "");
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
            String savedLog = WebDiagPlugin.readSnapshotLog(app);
            if (!savedLog.isEmpty()) {
                logBuf.append("=== журнал страницы (последний сохранённый) ===\n");
                logBuf.append(savedLog);
                if (!savedLog.endsWith("\n")) logBuf.append('\n');
                logBuf.append('\n');
            }
            logBuf.append("=== нативная диагностика Android (кнопки громкости ↑↓) ===\n");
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

            String note = webUnresponsive
                ? "Отчёт по кнопкам громкости (↑↓): экран WYX не отвечал (нативная оболочка Android)"
                : "Отчёт по кнопкам громкости (↑↓): нативная оболочка Android";
            String description = comment.isEmpty() ? note : comment + "\n\n" + note;

            DisplayMetrics dm = app.getResources().getDisplayMetrics();
            JSONObject meta = new JSONObject();
            meta.put("platform", "android");
            meta.put("via", "volume-combo-native");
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
