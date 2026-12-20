package com.yakaobang.app;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Paint;
import android.view.View;
import android.widget.RemoteViews;
import android.widget.RemoteViewsService;
import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

public class ScheduleWidgetService extends RemoteViewsService {
    @Override
    public RemoteViewsFactory onGetViewFactory(Intent intent) {
        return new WidgetListFactory(getApplicationContext());
    }

    static class RowItem {
        String id;
        String title;
        String subtitle;
        boolean done;
        boolean isTodo;
        boolean isNext;
        String dateKey;
    }

    static class WidgetListFactory implements RemoteViewsFactory {
        private final Context ctx;
        private final List<RowItem> rows = new ArrayList<>();

        WidgetListFactory(Context ctx) {
            this.ctx = ctx;
        }

        @Override
        public void onCreate() {
            reload();
        }

        @Override
        public void onDataSetChanged() {
            reload();
        }

        private void reload() {
            rows.clear();
            SharedPreferences prefs = ctx.getSharedPreferences(ScheduleWidgetProvider.PREFS_NAME, Context.MODE_PRIVATE);
            String activeTab = prefs.getString(ScheduleWidgetProvider.KEY_ACTIVE_TAB, "schedule");
            String raw = prefs.getString(ScheduleWidgetProvider.KEY_SNAPSHOT, "");
            if (raw == null || raw.trim().isEmpty()) return;

            try {
                JSONObject obj = new JSONObject(raw);
                String dateKey = obj.optString("dateKey", "");
                if ("todo".equals(activeTab)) {
                    JSONArray todoItems = obj.optJSONArray("todoItems");
                    if (todoItems != null && todoItems.length() > 0) {
                        // Undone first, done below
                        List<RowItem> undone = new ArrayList<>();
                        List<RowItem> doneList = new ArrayList<>();
                        for (int i = 0; i < todoItems.length(); i++) {
                            JSONObject t = todoItems.optJSONObject(i);
                            if (t == null) continue;
                            RowItem r = new RowItem();
                            r.id = t.optString("id", "t_" + i);
                            r.title = t.optString("text", "");
                            r.subtitle = "";
                            r.done = t.optBoolean("done", false);
                            r.isTodo = true;
                            r.dateKey = dateKey;
                            if (r.done) doneList.add(r);
                            else undone.add(r);
                        }
                        rows.addAll(undone);
                        rows.addAll(doneList);
                    } else {
                        JSONArray tLines = obj.optJSONArray("todoLines");
                        if (tLines != null) {
                            for (int i = 0; i < tLines.length(); i++) {
                                String line = tLines.optString(i, "").trim();
                                if (line.isEmpty()) continue;
                                RowItem r = new RowItem();
                                r.id = "";
                                r.title = line;
                                r.isTodo = true;
                                r.done = false;
                                r.dateKey = dateKey;
                                rows.add(r);
                            }
                        }
                    }
                } else {
                    JSONArray sItems = obj.optJSONArray("scheduleItems");
                    if (sItems != null && sItems.length() > 0) {
                        for (int i = 0; i < sItems.length(); i++) {
                            JSONObject s = sItems.optJSONObject(i);
                            if (s == null) continue;
                            RowItem r = new RowItem();
                            r.id = s.optString("id", "s_" + i);
                            r.title = s.optString("title", "");
                            String time = s.optString("time", "");
                            String loc = s.optString("location", "");
                            r.subtitle = time + (loc.isEmpty() ? "" : " · " + loc);
                            r.isNext = s.optBoolean("isNext", false);
                            r.isTodo = false;
                            r.dateKey = dateKey;
                            rows.add(r);
                        }
                    } else {
                        JSONArray sLines = obj.optJSONArray("scheduleLines");
                        if (sLines != null) {
                            for (int i = 0; i < sLines.length(); i++) {
                                String line = sLines.optString(i, "").trim();
                                if (line.isEmpty()) continue;
                                RowItem r = new RowItem();
                                r.title = line;
                                r.subtitle = "";
                                r.isTodo = false;
                                r.dateKey = dateKey;
                                rows.add(r);
                            }
                        }
                    }
                }
            } catch (Exception ignored) {}
        }

        @Override
        public void onDestroy() {
            rows.clear();
        }

        @Override
        public int getCount() {
            return rows.size();
        }

        @Override
        public RemoteViews getViewAt(int position) {
            if (position < 0 || position >= rows.size()) return null;
            RowItem r = rows.get(position);
            RemoteViews rv = new RemoteViews(ctx.getPackageName(), R.layout.widget_list_item);

            if (r.isTodo) {
                rv.setTextViewText(R.id.widget_item_icon, r.done ? "☑" : "☐");
                rv.setTextColor(R.id.widget_item_icon, r.done ? Color.parseColor("#10B981") : Color.parseColor("#0284C7"));
                rv.setTextViewText(R.id.widget_item_title, r.title);
                rv.setTextColor(R.id.widget_item_title, r.done ? Color.parseColor("#94A3B8") : Color.parseColor("#0F172A"));
                rv.setInt(R.id.widget_item_title, "setPaintFlags", r.done ? (Paint.STRIKE_THRU_TEXT_FLAG | Paint.ANTI_ALIAS_FLAG) : Paint.ANTI_ALIAS_FLAG);
                rv.setViewVisibility(R.id.widget_item_sub, View.GONE);

                Intent fill = new Intent();
                fill.setAction(ScheduleWidgetProvider.ACTION_TOGGLE_TODO);
                fill.putExtra("todo_id", r.id);
                fill.putExtra("date_key", r.dateKey);
                rv.setOnClickFillInIntent(R.id.widget_item_root, fill);
            } else {
                rv.setTextViewText(R.id.widget_item_icon, r.isNext ? "▶" : "•");
                rv.setTextColor(R.id.widget_item_icon, r.isNext ? Color.parseColor("#0284C7") : Color.parseColor("#64748B"));
                rv.setTextViewText(R.id.widget_item_title, r.title);
                rv.setTextColor(R.id.widget_item_title, r.isNext ? Color.parseColor("#0369A1") : Color.parseColor("#0F172A"));
                rv.setInt(R.id.widget_item_title, "setPaintFlags", Paint.ANTI_ALIAS_FLAG);
                if (r.subtitle != null && !r.subtitle.isEmpty()) {
                    rv.setTextViewText(R.id.widget_item_sub, r.subtitle);
                    rv.setViewVisibility(R.id.widget_item_sub, View.VISIBLE);
                } else {
                    rv.setViewVisibility(R.id.widget_item_sub, View.GONE);
                }

                Intent fill = new Intent();
                fill.setAction(ScheduleWidgetProvider.ACTION_OPEN_SCHEDULE);
                rv.setOnClickFillInIntent(R.id.widget_item_root, fill);
            }
            return rv;
        }

        @Override
        public RemoteViews getLoadingView() {
            return null;
        }

        @Override
        public int getViewTypeCount() {
            return 1;
        }

        @Override
        public long getItemId(int position) {
            return position;
        }

        @Override
        public boolean hasStableIds() {
            return false;
        }
    }
}
