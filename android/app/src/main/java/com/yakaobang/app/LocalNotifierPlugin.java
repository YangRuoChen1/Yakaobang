package com.yakaobang.app;

import android.Manifest;
import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import org.json.JSONObject;

@CapacitorPlugin(
    name = "LocalNotifier",
    permissions = {
        @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = "notifications")
    }
)
public class LocalNotifierPlugin extends Plugin {
    private static final String PREFS_NAME = "ykb_local_alarms";
    private static final String KEY_ALARM_IDS = "alarm_ids";

    @PluginMethod
    public void requestPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            call.resolve(ret);
            return;
        }
        if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            call.resolve(ret);
            return;
        }
        requestPermissionForAlias("notifications", call, "notificationsPermsCallback");
    }

    @PermissionCallback
    private void notificationsPermsCallback(PluginCall call) {
        boolean granted = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU
            || getPermissionState("notifications") == PermissionState.GRANTED
            || ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        call.resolve(ret);
    }

    @PluginMethod
    public void showNow(PluginCall call) {
        int id = call.getInt("id", (int) (System.currentTimeMillis() & 0x7fffffff));
        String title = call.getString("title", "鸭考帮提醒");
        String body = call.getString("body", "");
        ReminderReceiver.showNotification(getContext(), id, title, body);
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void syncAlarms(PluginCall call) {
        Context ctx = getContext();
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) {
            call.reject("AlarmManager unavailable");
            return;
        }
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String oldIdsStr = prefs.getString(KEY_ALARM_IDS, "");
        if (oldIdsStr != null && !oldIdsStr.isEmpty()) {
            String[] parts = oldIdsStr.split(",");
            for (String p : parts) {
                if (p == null || p.trim().isEmpty()) continue;
                try {
                    int oldId = Integer.parseInt(p.trim());
                    Intent cancelIntent = new Intent(ctx, ReminderReceiver.class);
                    PendingIntent oldPi = PendingIntent.getBroadcast(
                        ctx,
                        oldId,
                        cancelIntent,
                        PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE
                    );
                    if (oldPi != null) {
                        am.cancel(oldPi);
                        oldPi.cancel();
                    }
                } catch (Exception ignored) {}
            }
        }

        JSArray alarms = call.getArray("alarms");
        StringBuilder newIds = new StringBuilder();
        int scheduled = 0;
        long now = System.currentTimeMillis();

        if (alarms != null) {
            for (int i = 0; i < alarms.length(); i++) {
                JSONObject obj = alarms.optJSONObject(i);
                if (obj == null) continue;
                int id = obj.optInt("id", 2000 + i);
                long triggerAtMs = obj.optLong("triggerAtMs", 0L);
                String title = obj.optString("title", "鸭考帮提醒");
                String body = obj.optString("body", "");
                if (triggerAtMs <= now) continue;

                Intent intent = new Intent(ctx, ReminderReceiver.class);
                intent.putExtra("id", id);
                intent.putExtra("title", title);
                intent.putExtra("body", body);

                PendingIntent pi = PendingIntent.getBroadcast(
                    ctx,
                    id,
                    intent,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
                );
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                        if (am.canScheduleExactAlarms()) {
                            am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
                        } else {
                            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
                        }
                    } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                        am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
                    } else {
                        am.setExact(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
                    }
                    if (newIds.length() > 0) newIds.append(",");
                    newIds.append(id);
                    scheduled++;
                } catch (SecurityException se) {
                    try {
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
                        } else {
                            am.set(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
                        }
                        if (newIds.length() > 0) newIds.append(",");
                        newIds.append(id);
                        scheduled++;
                    } catch (Exception ignored) {}
                } catch (Exception ignored) {}
            }
        }

        prefs.edit().putString(KEY_ALARM_IDS, newIds.toString()).apply();
        JSObject ret = new JSObject();
        ret.put("scheduled", scheduled);
        call.resolve(ret);
    }

    @PluginMethod
    public void updateWidgetSnapshot(PluginCall call) {
        Context ctx = getContext();
        try {
            String headerTitle = call.getString("headerTitle", "今日日程 · 鸭考帮");
            String todoSummary = call.getString("todoSummary", "待办 0/0");
            String dateKey = call.getString("dateKey", "");
            JSArray scheduleLines = call.getArray("scheduleLines");
            JSArray todoLines = call.getArray("todoLines");
            JSArray scheduleItems = call.getArray("scheduleItems");
            JSArray todoItems = call.getArray("todoItems");

            JSONObject snap = new JSONObject();
            snap.put("headerTitle", headerTitle);
            snap.put("todoSummary", todoSummary);
            snap.put("dateKey", dateKey);
            snap.put("scheduleLines", scheduleLines != null ? scheduleLines : new JSArray());
            snap.put("todoLines", todoLines != null ? todoLines : new JSArray());
            snap.put("scheduleItems", scheduleItems != null ? scheduleItems : new JSArray());
            snap.put("todoItems", todoItems != null ? todoItems : new JSArray());

            SharedPreferences prefs = ctx.getSharedPreferences(ScheduleWidgetProvider.PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit().putString(ScheduleWidgetProvider.KEY_SNAPSHOT, snap.toString()).apply();

            ScheduleWidgetProvider.refreshAllWidgets(ctx);
            AppWidgetManager awm = AppWidgetManager.getInstance(ctx);
            int[] ids = awm.getAppWidgetIds(new ComponentName(ctx, ScheduleWidgetProvider.class));
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("count", ids != null ? ids.length : 0);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to update widget snapshot: " + e.getMessage());
        }
    }

    @PluginMethod
    public void consumePendingTodoToggles(PluginCall call) {
        Context ctx = getContext();
        SharedPreferences prefs = ctx.getSharedPreferences(ScheduleWidgetProvider.PREFS_NAME, Context.MODE_PRIVATE);
        String raw = prefs.getString(ScheduleWidgetProvider.KEY_PENDING_TOGGLES, "[]");
        prefs.edit().putString(ScheduleWidgetProvider.KEY_PENDING_TOGGLES, "[]").apply();
        try {
            JSArray arr = new JSArray(raw != null && !raw.isEmpty() ? raw : "[]");
            JSObject ret = new JSObject();
            ret.put("toggles", arr);
            call.resolve(ret);
        } catch (Exception e) {
            JSObject ret = new JSObject();
            ret.put("toggles", new JSArray());
            call.resolve(ret);
        }
    }
}
