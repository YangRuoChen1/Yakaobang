package com.yakaobang.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.widget.RemoteViews;
import org.json.JSONArray;
import org.json.JSONObject;

public class ScheduleWidgetProvider extends AppWidgetProvider {
    public static final String PREFS_NAME = "ykb_widget_prefs";
    public static final String KEY_SNAPSHOT = "snapshot_json";
    public static final String KEY_ACTIVE_TAB = "active_tab";
    public static final String KEY_PENDING_TOGGLES = "pending_todo_toggles";

    public static final String ACTION_SWITCH_TAB = "com.yakaobang.app.WIDGET_SWITCH_TAB";
    public static final String ACTION_TOGGLE_TODO = "com.yakaobang.app.WIDGET_TOGGLE_TODO";
    public static final String ACTION_OPEN_SCHEDULE = "com.yakaobang.app.WIDGET_OPEN_SCHEDULE";

    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        if (context == null || intent == null) return;
        String action = intent.getAction();
        if (ACTION_SWITCH_TAB.equals(action)) {
            String tab = intent.getStringExtra("tab");
            if (!"todo".equals(tab)) tab = "schedule";
            SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit().putString(KEY_ACTIVE_TAB, tab).apply();
            refreshAllWidgets(context);
        } else if (ACTION_TOGGLE_TODO.equals(action)) {
            String todoId = intent.getStringExtra("todo_id");
            String dateKey = intent.getStringExtra("date_key");
            if (todoId != null && !todoId.isEmpty()) {
                handleToggleTodoInPrefs(context, dateKey, todoId);
                refreshAllWidgets(context);
            }
        } else if (ACTION_OPEN_SCHEDULE.equals(action)) {
            Intent launch = new Intent(context, MainActivity.class);
            launch.putExtra("open_view", "schedule");
            launch.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            context.startActivity(launch);
        }
    }

    private void handleToggleTodoInPrefs(Context context, String dateKey, String todoId) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String raw = prefs.getString(KEY_SNAPSHOT, "");
        if (raw == null || raw.trim().isEmpty()) return;
        try {
            JSONObject obj = new JSONObject(raw);
            String targetDate = (dateKey != null && !dateKey.isEmpty()) ? dateKey : obj.optString("dateKey", "");
            JSONArray todoItems = obj.optJSONArray("todoItems");
            if (todoItems == null) return;
            boolean newDone = false;
            int doneCnt = 0;
            boolean found = false;
            for (int i = 0; i < todoItems.length(); i++) {
                JSONObject t = todoItems.optJSONObject(i);
                if (t == null) continue;
                boolean curDone = t.optBoolean("done", false);
                if (todoId.equals(t.optString("id", ""))) {
                    curDone = !curDone;
                    t.put("done", curDone);
                    newDone = curDone;
                    found = true;
                }
                if (curDone) doneCnt++;
            }
            if (!found) return;
            obj.put("todoSummary", "待办 " + doneCnt + "/" + todoItems.length());

            String pendingRaw = prefs.getString(KEY_PENDING_TOGGLES, "[]");
            JSONArray pendingArr = new JSONArray(pendingRaw != null ? pendingRaw : "[]");
            JSONObject rec = new JSONObject();
            rec.put("dateKey", targetDate);
            rec.put("todoId", todoId);
            rec.put("done", newDone);
            rec.put("updatedAt", System.currentTimeMillis());
            pendingArr.put(rec);

            prefs.edit()
                .putString(KEY_SNAPSHOT, obj.toString())
                .putString(KEY_PENDING_TOGGLES, pendingArr.toString())
                .apply();
        } catch (Exception ignored) {}
    }

    public static void refreshAllWidgets(Context context) {
        AppWidgetManager awm = AppWidgetManager.getInstance(context);
        int[] ids = awm.getAppWidgetIds(new ComponentName(context, ScheduleWidgetProvider.class));
        if (ids != null && ids.length > 0) {
            for (int id : ids) {
                updateAppWidget(context, awm, id);
            }
            awm.notifyAppWidgetViewDataChanged(ids, R.id.widget_list_view);
        }
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        if (context == null || appWidgetManager == null || appWidgetIds == null) return;
        for (int appWidgetId : appWidgetIds) {
            updateAppWidget(context, appWidgetManager, appWidgetId);
        }
        appWidgetManager.notifyAppWidgetViewDataChanged(appWidgetIds, R.id.widget_list_view);
    }

    public static void updateAppWidget(Context context, AppWidgetManager appWidgetManager, int appWidgetId) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String activeTab = prefs.getString(KEY_ACTIVE_TAB, "schedule");
        String raw = prefs.getString(KEY_SNAPSHOT, "");

        String headerTitle = "今日日程 · 鸭考帮";
        String todoSummary = "待办 0/0";
        if (raw != null && !raw.trim().isEmpty()) {
            try {
                JSONObject obj = new JSONObject(raw);
                headerTitle = obj.optString("headerTitle", headerTitle);
                todoSummary = obj.optString("todoSummary", todoSummary);
            } catch (Exception ignored) {}
        }

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_schedule);
        views.setTextViewText(R.id.widget_header_title, headerTitle);
        views.setTextViewText(R.id.widget_todo_summary, todoSummary);

        boolean isTodoTab = "todo".equals(activeTab);
        views.setInt(R.id.widget_tab_schedule, "setBackgroundColor", isTodoTab ? Color.parseColor("#E2E8F0") : Color.parseColor("#0F172A"));
        views.setTextColor(R.id.widget_tab_schedule, isTodoTab ? Color.parseColor("#334155") : Color.parseColor("#FFFFFF"));
        views.setInt(R.id.widget_tab_todo, "setBackgroundColor", isTodoTab ? Color.parseColor("#0F172A") : Color.parseColor("#E2E8F0"));
        views.setTextColor(R.id.widget_tab_todo, isTodoTab ? Color.parseColor("#FFFFFF") : Color.parseColor("#334155"));
        views.setTextViewText(R.id.widget_empty_view, isTodoTab ? "今日清单已全部完成 🎉" : "今日无课，自由安排 ✨");

        // Tab switch PendingIntents
        Intent swSch = new Intent(context, ScheduleWidgetProvider.class);
        swSch.setAction(ACTION_SWITCH_TAB);
        swSch.putExtra("tab", "schedule");
        views.setOnClickPendingIntent(R.id.widget_tab_schedule, PendingIntent.getBroadcast(
            context, 8101, swSch, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        ));

        Intent swTodo = new Intent(context, ScheduleWidgetProvider.class);
        swTodo.setAction(ACTION_SWITCH_TAB);
        swTodo.putExtra("tab", "todo");
        views.setOnClickPendingIntent(R.id.widget_tab_todo, PendingIntent.getBroadcast(
            context, 8102, swTodo, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        ));

        // Header opens MainActivity schedule view
        Intent openIntent = new Intent(context, MainActivity.class);
        openIntent.putExtra("open_view", "schedule");
        openIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        views.setOnClickPendingIntent(R.id.widget_header_area, PendingIntent.getActivity(
            context, 9001 + appWidgetId, openIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        ));

        // Scrollable RemoteViewsService ListView
        Intent svcIntent = new Intent(context, ScheduleWidgetService.class);
        svcIntent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
        svcIntent.setData(Uri.parse(svcIntent.toUri(Intent.URI_INTENT_SCHEME)));
        views.setRemoteAdapter(R.id.widget_list_view, svcIntent);
        views.setEmptyView(R.id.widget_list_view, R.id.widget_empty_view);

        // Template for list item clicks (must be mutable on API 31+ for fillInIntent extras)
        int tplFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.S) {
            tplFlags |= PendingIntent.FLAG_MUTABLE;
        }
        Intent tplIntent = new Intent(context, ScheduleWidgetProvider.class);
        PendingIntent tplPi = PendingIntent.getBroadcast(context, 8200 + appWidgetId, tplIntent, tplFlags);
        views.setPendingIntentTemplate(R.id.widget_list_view, tplPi);

        appWidgetManager.updateAppWidget(appWidgetId, views);
    }
}
