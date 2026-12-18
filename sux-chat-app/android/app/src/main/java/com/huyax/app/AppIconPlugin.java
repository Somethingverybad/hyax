package com.huyax.app;

import android.content.ComponentName;
import android.content.Context;
import android.content.pm.PackageManager;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.Arrays;
import java.util.List;

/**
 * Безопасная смена иконки приложения на главном экране Android.
 *
 * Все варианты иконки (включая стандартную MainActivityDefault) оформлены как
 * activity-alias на .MainActivity, а сама .MainActivity НИКОГДА не выключается —
 * иначе перестают открываться пуши сообщений, полноэкранные входящие звонки,
 * ссылки wyx.su / whoyax:// и меню «Поделиться в WYX».
 */
@CapacitorPlugin(name = "AndroidAppIcon")
public class AppIconPlugin extends Plugin {

    private static final String MAIN_ACTIVITY = "com.huyax.app.MainActivity";
    private static final String DEFAULT_ALIAS = "MainActivityDefault";
    private static final List<String> ALIASES = Arrays.asList(
        DEFAULT_ALIAS,
        "MainActivityDarkGlass",
        "MainActivityNewYear"
    );

    @Override
    public void load() {
        super.load();
        healComponentState();
    }

    private ComponentName cn(String pkg, String shortOrFull) {
        String full = shortOrFull.startsWith("com.") ? shortOrFull : ("com.huyax.app." + shortOrFull);
        return new ComponentName(pkg, full);
    }

    /**
     * Лечит состояние компонентов после обновления со старых сборок (<= 1477),
     * где переключение иконки могло отключить саму .MainActivity или оставить
     * одновременно включёнными новый MainActivityDefault и прежний альтернативный alias.
     */
    private void healComponentState() {
        try {
            Context ctx = getContext();
            if (ctx == null) return;
            PackageManager pm = ctx.getPackageManager();
            String pkg = ctx.getPackageName();

            ComponentName mainCn = cn(pkg, MAIN_ACTIVITY);
            if (pm.getComponentEnabledSetting(mainCn) == PackageManager.COMPONENT_ENABLED_STATE_DISABLED) {
                pm.setComponentEnabledSetting(
                    mainCn,
                    PackageManager.COMPONENT_ENABLED_STATE_DEFAULT,
                    PackageManager.DONT_KILL_APP
                );
            }

            String activeAlt = null;
            for (String alias : ALIASES) {
                if (DEFAULT_ALIAS.equals(alias)) continue;
                if (pm.getComponentEnabledSetting(cn(pkg, alias)) == PackageManager.COMPONENT_ENABLED_STATE_ENABLED) {
                    activeAlt = alias;
                    break;
                }
            }
            if (activeAlt != null) {
                ComponentName defCn = cn(pkg, DEFAULT_ALIAS);
                if (pm.getComponentEnabledSetting(defCn) != PackageManager.COMPONENT_ENABLED_STATE_DISABLED) {
                    pm.setComponentEnabledSetting(
                        defCn,
                        PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                        PackageManager.DONT_KILL_APP
                    );
                }
            }
        } catch (Exception ignored) {
        }
    }

    private String currentAliasShortName(PackageManager pm, String pkg) {
        for (String alias : ALIASES) {
            if (DEFAULT_ALIAS.equals(alias)) continue;
            if (pm.getComponentEnabledSetting(cn(pkg, alias)) == PackageManager.COMPONENT_ENABLED_STATE_ENABLED) {
                return alias;
            }
        }
        return "";
    }

    @PluginMethod
    public void isSupported(PluginCall call) {
        healComponentState();
        Context ctx = getContext();
        PackageManager pm = ctx.getPackageManager();
        String pkg = ctx.getPackageName();

        JSArray declared = new JSArray();
        for (String alias : ALIASES) {
            declared.put(alias);
        }
        JSObject ret = new JSObject();
        ret.put("value", true);
        ret.put("safe", true);
        ret.put("declared", declared);
        ret.put("current", currentAliasShortName(pm, pkg));
        call.resolve(ret);
    }

    @PluginMethod
    public void setIcon(PluginCall call) {
        String alias = call.getString("alias", "");
        String targetShort = (alias == null || alias.isEmpty()) ? DEFAULT_ALIAS : alias;

        if (!ALIASES.contains(targetShort)) {
            call.reject("Unknown icon alias: " + targetShort);
            return;
        }

        Context ctx = getContext();
        PackageManager pm = ctx.getPackageManager();
        String pkg = ctx.getPackageName();

        ComponentName mainCn = cn(pkg, MAIN_ACTIVITY);
        if (pm.getComponentEnabledSetting(mainCn) == PackageManager.COMPONENT_ENABLED_STATE_DISABLED) {
            pm.setComponentEnabledSetting(
                mainCn,
                PackageManager.COMPONENT_ENABLED_STATE_DEFAULT,
                PackageManager.DONT_KILL_APP
            );
        }

        // Сначала включаем выбранный alias, и только затем отключаем остальные,
        // чтобы у приложения ни на мгновение не оставалось 0 активных иконок лаунчера.
        pm.setComponentEnabledSetting(
            cn(pkg, targetShort),
            PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
            PackageManager.DONT_KILL_APP
        );

        for (String a : ALIASES) {
            if (!a.equals(targetShort)) {
                pm.setComponentEnabledSetting(
                    cn(pkg, a),
                    PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                    PackageManager.DONT_KILL_APP
                );
            }
        }

        JSObject ret = new JSObject();
        ret.put("current", DEFAULT_ALIAS.equals(targetShort) ? "" : targetShort);
        call.resolve(ret);
    }
}
