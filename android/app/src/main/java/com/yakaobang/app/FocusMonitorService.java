package com.yakaobang.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.app.usage.UsageEvents;
import android.app.usage.UsageStats;
import android.app.usage.UsageStatsManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ResolveInfo;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.provider.Settings;
import android.telecom.TelecomManager;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

public class FocusMonitorService extends Service {
    public static final String CHANNEL_ID = "ykb_focus_guard";
    public static final int NOTIF_ID = 990100;
    public static final String ACTION_START = "com.yakaobang.app.FOCUS_GUARD_START";
    public static final String ACTION_STOP = "com.yakaobang.app.FOCUS_GUARD_STOP";
    public static final String ACTION_DOMAIN_BLOCK = "com.yakaobang.app.FOCUS_GUARD_DOMAIN_BLOCK";

    public static final String EXTRA_PACKAGES = "allowed_packages";
    public static final String EXTRA_DOMAINS = "allowed_domains";
    public static final String EXTRA_SUBJECT = "subject";
    public static final String EXTRA_BLOCKED_LABEL = "blocked_label";

    public static volatile boolean isRunning = false;
    public static volatile Set<String> allowedPackages = new HashSet<>();
    public static volatile Set<String> allowedDomains = new HashSet<>();
    public static volatile String currentSubject = "专注学习";

    private static final Set<String> ALWAYS_ALLOWED_STATIC = new HashSet<>(Arrays.asList(
        "com.yakaobang.app",
        "com.android.settings",
        "com.android.systemui",
        "com.android.dialer",
        "com.android.incallui",
        "com.android.server.telecom",
        "com.google.android.dialer",
        "com.google.android.permissioncontroller",
        "com.android.permissioncontroller",
        "android"
    ));

    private Handler handler;
    private Runnable pollRunnable;
    private WindowManager windowManager;
    private View overlayView;
    private TextView overlayDetailText;
    private boolean overlayShown = false;
    private String lastForegroundPkg = "";
    private Set<String> dynamicSafePackages = new HashSet<>();
    private long lastDomainBlockMs = 0L;

    @Override
    public void onCreate() {
        super.onCreate();
        handler = new Handler(Looper.getMainLooper());
        windowManager = (WindowManager) getSystemService(WINDOW_SERVICE);
        ensureChannel();
        refreshDynamicSafePackages();

        pollRunnable = new Runnable() {
            @Override
            public void run() {
                if (!isRunning) return;
                checkForegroundApp();
                handler.postDelayed(this, 1000);
            }
        };
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            stopGuard();
            return START_NOT_STICKY;
        }

        if (intent != null && ACTION_DOMAIN_BLOCK.equals(intent.getAction())) {
            if (isRunning) {
                String domain = intent.getStringExtra(EXTRA_BLOCKED_LABEL);
                lastDomainBlockMs = System.currentTimeMillis();
                showOverlay("该网站 (" + (domain != null ? domain : "未知域名") + ") 不在专注白名单中");
            }
            return START_STICKY;
        }

        if (intent != null) {
            ArrayList<String> pkgs = intent.getStringArrayListExtra(EXTRA_PACKAGES);
            ArrayList<String> domains = intent.getStringArrayListExtra(EXTRA_DOMAINS);
            String subj = intent.getStringExtra(EXTRA_SUBJECT);

            Set<String> newPkgs = new HashSet<>();
            if (pkgs != null) {
                for (String p : pkgs) {
                    if (p != null && !p.trim().isEmpty()) {
                        newPkgs.add(p.trim());
                    }
                }
            }
            allowedPackages = newPkgs;

            Set<String> newDomains = new HashSet<>();
            if (domains != null) {
                for (String d : domains) {
                    if (d != null && !d.trim().isEmpty()) {
                        newDomains.add(normalizeDomain(d));
                    }
                }
            }
            allowedDomains = newDomains;

            if (subj != null && !subj.trim().isEmpty()) {
                currentSubject = subj.trim();
            } else {
                currentSubject = "专注学习";
            }
        }

        refreshDynamicSafePackages();
        isRunning = true;
        startForeground(NOTIF_ID, buildNotification());
        handler.removeCallbacks(pollRunnable);
        handler.post(pollRunnable);
        return START_STICKY;
    }

    private void stopGuard() {
        isRunning = false;
        if (handler != null && pollRunnable != null) {
            handler.removeCallbacks(pollRunnable);
        }
        hideOverlay();
        stopForeground(true);
        stopSelf();
    }

    @Override
    public void onDestroy() {
        isRunning = false;
        if (handler != null && pollRunnable != null) {
            handler.removeCallbacks(pollRunnable);
        }
        hideOverlay();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void ensureChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (nm != null && nm.getNotificationChannel(CHANNEL_ID) == null) {
                NotificationChannel ch = new NotificationChannel(
                    CHANNEL_ID,
                    "专注守护服务",
                    NotificationManager.IMPORTANCE_LOW
                );
                ch.setDescription("专注期间在后台守护白名单应用");
                nm.createNotificationChannel(ch);
            }
        }
    }

    private Notification buildNotification() {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            piFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent pi = PendingIntent.getActivity(this, 0, openIntent, piFlags);

        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? new Notification.Builder(this, CHANNEL_ID)
            : new Notification.Builder(this);

        builder.setSmallIcon(getApplicationInfo().icon)
            .setContentTitle("⏱️ 鸭考帮专注守护中")
            .setContentText("正在专注：" + currentSubject + "（非白名单应用将被拦截）")
            .setContentIntent(pi)
            .setOngoing(true);
        return builder.build();
    }

    private void refreshDynamicSafePackages() {
        Set<String> safe = new HashSet<>(ALWAYS_ALLOWED_STATIC);
        safe.add(getPackageName());

        try {
            Intent homeIntent = new Intent(Intent.ACTION_MAIN);
            homeIntent.addCategory(Intent.CATEGORY_HOME);
            ResolveInfo ri = getPackageManager().resolveActivity(homeIntent, 0);
            if (ri != null && ri.activityInfo != null && ri.activityInfo.packageName != null) {
                safe.add(ri.activityInfo.packageName);
            }
        } catch (Exception ignored) {}

        try {
            String ime = Settings.Secure.getString(getContentResolver(), Settings.Secure.DEFAULT_INPUT_METHOD);
            if (ime != null && ime.contains("/")) {
                safe.add(ime.substring(0, ime.indexOf("/")));
            }
        } catch (Exception ignored) {}

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                TelecomManager tm = (TelecomManager) getSystemService(Context.TELECOM_SERVICE);
                if (tm != null && tm.getDefaultDialerPackage() != null) {
                    safe.add(tm.getDefaultDialerPackage());
                }
            }
        } catch (Exception ignored) {}

        dynamicSafePackages = safe;
    }

    private String getForegroundPackage() {
        try {
            UsageStatsManager usm = (UsageStatsManager) getSystemService(Context.USAGE_STATS_SERVICE);
            if (usm == null) return "";
            long end = System.currentTimeMillis();
            long begin = end - 5000;
            UsageEvents events = usm.queryEvents(begin, end);
            UsageEvents.Event event = new UsageEvents.Event();
            String latestPkg = "";
            long latestTs = 0L;
            while (events.hasNextEvent()) {
                events.getNextEvent(event);
                int t = event.getEventType();
                if (t == UsageEvents.Event.MOVE_TO_FOREGROUND || t == UsageEvents.Event.ACTIVITY_RESUMED) {
                    if (event.getTimeStamp() >= latestTs && event.getPackageName() != null) {
                        latestTs = event.getTimeStamp();
                        latestPkg = event.getPackageName();
                    }
                }
            }
            if (!latestPkg.isEmpty()) {
                lastForegroundPkg = latestPkg;
                return latestPkg;
            }
            if (!lastForegroundPkg.isEmpty()) {
                return lastForegroundPkg;
            }
            List<UsageStats> stats = usm.queryUsageStats(UsageStatsManager.INTERVAL_DAILY, end - 60000, end);
            if (stats != null) {
                UsageStats recent = null;
                for (UsageStats s : stats) {
                    if (recent == null || s.getLastTimeUsed() > recent.getLastTimeUsed()) {
                        recent = s;
                    }
                }
                if (recent != null && recent.getPackageName() != null) {
                    lastForegroundPkg = recent.getPackageName();
                    return lastForegroundPkg;
                }
            }
        } catch (Exception ignored) {}
        return "";
    }

    private void checkForegroundApp() {
        String pkg = getForegroundPackage();
        if (pkg == null || pkg.isEmpty()) return;

        if (getPackageName().equals(pkg)) {
            hideOverlay();
            return;
        }

        if (dynamicSafePackages.contains(pkg) || allowedPackages.contains(pkg)) {
            if (System.currentTimeMillis() - lastDomainBlockMs > 2500) {
                hideOverlay();
            }
            return;
        }

        showOverlay("该应用不在专注白名单中（" + pkg + "）");
    }

    private void showOverlay(String detail) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(this)) {
            return;
        }
        handler.post(() -> {
            try {
                if (overlayView == null) {
                    overlayView = buildOverlayView();
                }
                if (overlayDetailText != null) {
                    overlayDetailText.setText(detail);
                }
                if (!overlayShown && windowManager != null) {
                    int type = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                        ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                        : WindowManager.LayoutParams.TYPE_PHONE;
                    WindowManager.LayoutParams lp = new WindowManager.LayoutParams(
                        WindowManager.LayoutParams.MATCH_PARENT,
                        WindowManager.LayoutParams.MATCH_PARENT,
                        type,
                        WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
                            | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON,
                        PixelFormat.TRANSLUCENT
                    );
                    lp.gravity = Gravity.CENTER;
                    windowManager.addView(overlayView, lp);
                    overlayShown = true;
                }
            } catch (Exception ignored) {}
        });
    }

    private void hideOverlay() {
        handler.post(() -> {
            if (overlayShown && overlayView != null && windowManager != null) {
                try {
                    windowManager.removeView(overlayView);
                } catch (Exception ignored) {}
                overlayShown = false;
            }
        });
    }

    private int dp(int val) {
        return (int) TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP, val, getResources().getDisplayMetrics()
        );
    }

    private View buildOverlayView() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER);
        root.setBackgroundColor(Color.parseColor("#E60F172A"));
        root.setPadding(dp(28), dp(28), dp(28), dp(28));

        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setGravity(Gravity.CENTER_HORIZONTAL);
        card.setPadding(dp(24), dp(28), dp(24), dp(24));
        GradientDrawable cardBg = new GradientDrawable();
        cardBg.setColor(Color.parseColor("#FFFFFF"));
        cardBg.setCornerRadius(dp(20));
        card.setBackground(cardBg);

        TextView iconTv = new TextView(this);
        iconTv.setText("⏱️");
        iconTv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 40);
        iconTv.setGravity(Gravity.CENTER);
        card.addView(iconTv);

        TextView titleTv = new TextView(this);
        titleTv.setText("正在专注中 · 该应用不在白名单");
        titleTv.setTextColor(Color.parseColor("#0F172A"));
        titleTv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
        titleTv.setTypeface(null, Typeface.BOLD);
        titleTv.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams titleLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        titleLp.topMargin = dp(12);
        card.addView(titleTv, titleLp);

        overlayDetailText = new TextView(this);
        overlayDetailText.setTextColor(Color.parseColor("#475569"));
        overlayDetailText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        overlayDetailText.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams detailLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        detailLp.topMargin = dp(8);
        detailLp.bottomMargin = dp(20);
        card.addView(overlayDetailText, detailLp);

        Button backBtn = new Button(this);
        backBtn.setText("返回鸭考帮继续专注");
        backBtn.setTextColor(Color.WHITE);
        backBtn.setAllCaps(false);
        backBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        GradientDrawable backBg = new GradientDrawable();
        backBg.setColor(Color.parseColor("#1D4ED8"));
        backBg.setCornerRadius(dp(12));
        backBtn.setBackground(backBg);
        backBtn.setOnClickListener(v -> {
            hideOverlay();
            Intent openIntent = new Intent(this, MainActivity.class);
            openIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            startActivity(openIntent);
        });
        LinearLayout.LayoutParams backLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, dp(48)
        );
        card.addView(backBtn, backLp);

        Button stopBtn = new Button(this);
        stopBtn.setText("临时关闭守护");
        stopBtn.setTextColor(Color.parseColor("#64748B"));
        stopBtn.setAllCaps(false);
        stopBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        GradientDrawable stopBg = new GradientDrawable();
        stopBg.setColor(Color.parseColor("#F1F5F9"));
        stopBg.setCornerRadius(dp(12));
        stopBtn.setBackground(stopBg);
        stopBtn.setOnClickListener(v -> stopGuard());
        LinearLayout.LayoutParams stopLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, dp(42)
        );
        stopLp.topMargin = dp(10);
        card.addView(stopBtn, stopLp);

        LinearLayout.LayoutParams cardLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        root.addView(card, cardLp);
        return root;
    }

    public static String normalizeDomain(String raw) {
        if (raw == null) return "";
        String s = raw.trim().toLowerCase(Locale.ROOT);
        int schemeIdx = s.indexOf("://");
        if (schemeIdx >= 0) s = s.substring(schemeIdx + 3);
        int slashIdx = s.indexOf("/");
        if (slashIdx >= 0) s = s.substring(0, slashIdx);
        int qIdx = s.indexOf("?");
        if (qIdx >= 0) s = s.substring(0, qIdx);
        int hashIdx = s.indexOf("#");
        if (hashIdx >= 0) s = s.substring(0, hashIdx);
        int colonIdx = s.indexOf(":");
        if (colonIdx >= 0) s = s.substring(0, colonIdx);
        if (s.startsWith("www.")) s = s.substring(4);
        return s.trim();
    }

    public static void triggerDomainBlock(Context context, String domain) {
        if (!isRunning) return;
        try {
            Intent i = new Intent(context, FocusMonitorService.class);
            i.setAction(ACTION_DOMAIN_BLOCK);
            i.putExtra(EXTRA_BLOCKED_LABEL, domain);
            context.startService(i);
        } catch (Exception ignored) {}
    }
}
