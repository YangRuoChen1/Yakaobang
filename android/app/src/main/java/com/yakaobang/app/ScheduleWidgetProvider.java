package com.yakaobang.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.widget.RemoteViews;
import org.json.JSONArray;
import org.json.JSONObject;

public class ScheduleWidgetProvider extends AppWidgetProvider {
    public static final String PREFS_NAME = "ykb_widget_prefs";
    public static final String KEY_SNAPSHOT = "snapshot_json";

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        if (context == null || appWidgetManager == null || appWidgetIds == null) return;
        for (int appWidgetId : appWidgetIds) {
            updateAppWidget(context, appWidgetManager, appWidgetId);
        }
    }

    public static void updateAppWidget(Context context, AppWidgetManager appWidgetManager, int appWidgetId) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String raw = prefs.getString(KEY_SNAPSHOT, "");

        String headerTitle = "今日日程 · 鸭考帮";
        String todoSummary = "待办 0/0";
        String scheduleText = "请登录鸭考帮查看今日日程";
        String todoText = "";

        if (raw != null && !raw.trim().isEmpty()) {
            try {
                JSONObject obj = new JSONObject(raw);
                headerTitle = obj.optString("headerTitle", headerTitle);
                todoSummary = obj.optString("todoSummary", todoSummary);

                JSONArray sArr = obj.optJSONArray("scheduleLines");
                if (sArr != null && sArr.length() > 0) {
                    StringBuilder sb = new StringBuilder();
                    int limit = Math.min(4, sArr.length());
                    for (int i = 0; i < limit; i++) {
                        String line = sArr.optString(i, "").trim();
                        if (line.isEmpty()) continue;
                        if (sb.length() > 0) sb.append("\n");
                        sb.append(line);
                    }
                    scheduleText = sb.length() > 0 ? sb.toString() : "今日无课，自由安排 ✨";
                } else {
                    scheduleText = "今日无课，自由安排 ✨";
                }

                JSONArray tArr = obj.optJSONArray("todoLines");
                if (tArr != null && tArr.length() > 0) {
                    StringBuilder tb = new StringBuilder();
                    int limit = Math.min(3, tArr.length());
                    for (int i = 0; i < limit; i++) {
                        String line = tArr.optString(i, "").trim();
                        if (line.isEmpty()) continue;
                        if (tb.length() > 0) tb.append("\n");
                        tb.append("☐ ").append(line);
                    }
                    todoText = tb.length() > 0 ? tb.toString() : "今日清单已全部完成 🎉";
                } else {
                    todoText = "今日清单已全部完成 🎉";
                }
            } catch (Exception ignored) {}
        }

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_schedule);
        views.setTextViewText(R.id.widget_header_title, headerTitle);
        views.setTextViewText(R.id.widget_todo_summary, todoSummary);
        views.setTextViewText(R.id.widget_schedule_lines, scheduleText);
        views.setTextViewText(R.id.widget_todo_lines, todoText);

        Intent intent = new Intent(context, MainActivity.class);
        intent.putExtra("open_view", "schedule");
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(
            context,
            9001 + appWidgetId,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        views.setOnClickPendingIntent(R.id.widget_root, pi);
        appWidgetManager.updateAppWidget(appWidgetId, views);
    }
}
