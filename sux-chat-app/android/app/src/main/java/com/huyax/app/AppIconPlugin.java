package com.huyax.app;

import android.content.ComponentName;
import android.content.Context;
import android.content.pm.PackageManager;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.Arrays;
import java.util.List;

/**
 * Смена иконки приложения на главном экране Android через activity-alias
 * в AndroidManifest.xml (основная .MainActivity остаётся по умолчанию).
 */
@CapacitorPlugin(name = "AndroidAppIcon")
public class AppIconPlugin extends Plugin {

    private static final String DEFAULT_COMPONENT = "com.huyax.app.MainActivity";
    private static final List<String> ALIASES = Arrays.asList(
        "com.huyax.app.MainActivityDarkGlass",
        "com.huyax.app.MainActivityNewYear"
    );

    @PluginMethod
    public void setIcon(PluginCall call) {
        String alias = call.getString("alias", "");
        String target = (alias == null || alias.isEmpty())
            ? DEFAULT_COMPONENT
            : "com.huyax.app." + alias;

        if (!target.equals(DEFAULT_COMPONENT) && !ALIASES.contains(target)) {
            call.reject("Unknown icon alias");
            return;
        }

        Context ctx = getContext();
        PackageManager pm = ctx.getPackageManager();
        String pkg = ctx.getPackageName();

        pm.setComponentEnabledSetting(
            new ComponentName(pkg, target),
            PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
            PackageManager.DONT_KILL_APP
        );

        if (!DEFAULT_COMPONENT.equals(target)) {
            pm.setComponentEnabledSetting(
                new ComponentName(pkg, DEFAULT_COMPONENT),
                PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                PackageManager.DONT_KILL_APP
            );
        }
        for (String a : ALIASES) {
            if (!a.equals(target)) {
                pm.setComponentEnabledSetting(
                    new ComponentName(pkg, a),
                    PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                    PackageManager.DONT_KILL_APP
                );
            }
        }
        call.resolve();
    }
}
