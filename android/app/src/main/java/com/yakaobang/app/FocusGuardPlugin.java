package com.yakaobang.app;

import android.app.AppOpsManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.BitmapDrawable;
import android.graphics.drawable.Drawable;
import android.net.Uri;
import android.os.Build;
import android.os.Process;
import android.provider.Settings;
import android.text.TextUtils;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.json.JSONException;

@CapacitorPlugin(name = "FocusGuard")
public class FocusGuardPlugin extends Plugin {

    @PluginMethod
    public void getInstalledApps(PluginCall call) {
        new Thread(() -> {
            try {
                Context ctx = getContext();
                PackageManager pm = ctx.getPackageManager();
                Intent mainIntent = new Intent(Intent.ACTION_MAIN, null);
                mainIntent.addCategory(Intent.CATEGORY_LAUNCHER);
                List<ResolveInfo> list = pm.queryIntentActivities(mainIntent, 0);

                Set<String> seen = new HashSet<>();
                List<JSObject> items = new ArrayList<>();
                String selfPkg = ctx.getPackageName();

                for (ResolveInfo ri : list) {
                    if (ri.activityInfo == null || ri.activityInfo.packageName == null) continue;
                    String pkg = ri.activityInfo.packageName;
                    if (pkg.equals(selfPkg) || seen.contains(pkg)) continue;
                    seen.add(pkg);

                    String label = pkg;
                    try {
                        CharSequence l = ri.loadLabel(pm);
                        if (l != null && l.length() > 0) label = l.toString();
                    } catch (Exception ignored) {}

                    String iconB64 = "";
                    try {
                        Drawable d = ri.loadIcon(pm);
                        iconB64 = drawableToBase64Png(d, 48);
                    } catch (Exception ignored) {}

                    JSObject obj = new JSObject();
                    obj.put("name", label);
                    obj.put("packageName", pkg);
                    obj.put("iconBase64", iconB64);
                    items.add(obj);
                }

                Collections.sort(items, (a, b) -> {
                    String na = a.getString("name", "");
                    String nb = b.getString("name", "");
                    return na.compareToIgnoreCase(nb);
                });

                JSArray arr = new JSArray();
                for (JSObject item : items) arr.put(item);

                JSObject ret = new JSObject();
                ret.put("apps", arr);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("获取已安装应用失败: " + e.getMessage());
            }
        }).start();
    }

    private String drawableToBase64Png(Drawable drawable, int sizePx) {
        if (drawable == null) return "";
        Bitmap bitmap;
        if (drawable instanceof BitmapDrawable && ((BitmapDrawable) drawable).getBitmap() != null) {
            bitmap = Bitmap.createScaledBitmap(((BitmapDrawable) drawable).getBitmap(), sizePx, sizePx, true);
        } else {
            bitmap = Bitmap.createBitmap(sizePx, sizePx, Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(bitmap);
            drawable.setBounds(0, 0, sizePx, sizePx);
            drawable.draw(canvas);
        }
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        bitmap.compress(Bitmap.CompressFormat.PNG, 85, baos);
        return "data:image/png;base64," + Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP);
    }

    @PluginMethod
    public void checkPermissions(PluginCall call) {
        Context ctx = getContext();
        JSObject ret = new JSObject();
        ret.put("usageStats", hasUsageStatsPermission(ctx));
        ret.put("overlay", hasOverlayPermission(ctx));
        ret.put("accessibility", isAccessibilityEnabled(ctx));
        call.resolve(ret);
    }

    @PluginMethod
    public void openPermissionSettings(PluginCall call) {
        String type = call.getString("type", "");
        Context ctx = getContext();
        try {
            Intent intent;
            if ("usageStats".equals(type)) {
                intent = new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS);
            } else if ("overlay".equals(type)) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    intent = new Intent(
                        Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                        Uri.parse("package:" + ctx.getPackageName())
                    );
                } else {
                    intent = new Intent(Settings.ACTION_SETTINGS);
                }
            } else if ("accessibility".equals(type)) {
                intent = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
            } else {
                intent = new Intent(Settings.ACTION_SETTINGS);
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(intent);
            call.resolve(new JSObject().put("ok", true));
        } catch (Exception e) {
            try {
                Intent fallback = new Intent(Settings.ACTION_SETTINGS);
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(fallback);
                call.resolve(new JSObject().put("ok", true));
            } catch (Exception e2) {
                call.reject("打开权限设置失败: " + e2.getMessage());
            }
        }
    }

    @PluginMethod
    public void startFocusGuard(PluginCall call) {
        try {
            Context ctx = getContext();
            JSArray pkgsArr = call.getArray("allowedPackages", new JSArray());
            JSArray domainsArr = call.getArray("allowedDomains", new JSArray());
            String subject = call.getString("subject", "专注学习");

            ArrayList<String> pkgs = new ArrayList<>();
            if (pkgsArr != null) {
                for (int i = 0; i < pkgsArr.length(); i++) {
                    try {
                        String p = pkgsArr.getString(i);
                        if (p != null && !p.trim().isEmpty()) pkgs.add(p.trim());
                    } catch (JSONException ignored) {}
                }
            }

            ArrayList<String> domains = new ArrayList<>();
            if (domainsArr != null) {
                for (int i = 0; i < domainsArr.length(); i++) {
                    try {
                        String d = domainsArr.getString(i);
                        if (d != null && !d.trim().isEmpty()) domains.add(d.trim());
                    } catch (JSONException ignored) {}
                }
            }

            Intent svc = new Intent(ctx, FocusMonitorService.class);
            svc.setAction(FocusMonitorService.ACTION_START);
            svc.putStringArrayListExtra(FocusMonitorService.EXTRA_PACKAGES, pkgs);
            svc.putStringArrayListExtra(FocusMonitorService.EXTRA_DOMAINS, domains);
            svc.putExtra(FocusMonitorService.EXTRA_SUBJECT, subject);

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                ctx.startForegroundService(svc);
            } else {
                ctx.startService(svc);
            }
            call.resolve(new JSObject().put("started", true));
        } catch (Exception e) {
            call.reject("启动专注守护失败: " + e.getMessage());
        }
    }

    @PluginMethod
    public void stopFocusGuard(PluginCall call) {
        try {
            Context ctx = getContext();
            Intent svc = new Intent(ctx, FocusMonitorService.class);
            svc.setAction(FocusMonitorService.ACTION_STOP);
            ctx.startService(svc);
            call.resolve(new JSObject().put("stopped", true));
        } catch (Exception e) {
            FocusMonitorService.isRunning = false;
            call.resolve(new JSObject().put("stopped", true));
        }
    }

    private boolean hasUsageStatsPermission(Context ctx) {
        try {
            AppOpsManager appOps = (AppOpsManager) ctx.getSystemService(Context.APP_OPS_SERVICE);
            if (appOps == null) return false;
            int mode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                ? appOps.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), ctx.getPackageName())
                : appOps.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), ctx.getPackageName());
            return mode == AppOpsManager.MODE_ALLOWED;
        } catch (Exception e) {
            return false;
        }
    }

    private boolean hasOverlayPermission(Context ctx) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            return Settings.canDrawOverlays(ctx);
        }
        return true;
    }

    private boolean isAccessibilityEnabled(Context ctx) {
        try {
            String expected = ctx.getPackageName() + "/" + FocusAccessibilityService.class.getName();
            String enabled = Settings.Secure.getString(
                ctx.getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
            );
            if (enabled == null || enabled.isEmpty()) return false;
            TextUtils.SimpleStringSplitter splitter = new TextUtils.SimpleStringSplitter(':');
            splitter.setString(enabled);
            while (splitter.hasNext()) {
                String svc = splitter.next();
                if (svc.equalsIgnoreCase(expected) || svc.contains(FocusAccessibilityService.class.getSimpleName())) {
                    return true;
                }
            }
        } catch (Exception ignored) {}
        return false;
    }
}
