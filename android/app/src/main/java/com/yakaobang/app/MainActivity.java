package com.yakaobang.app;

import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private boolean pendingOpenSchedule = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(AppUpdaterPlugin.class);
        registerPlugin(LocalNotifierPlugin.class);
        registerPlugin(FocusGuardPlugin.class);
        super.onCreate(savedInstanceState);

        View rootView = findViewById(android.R.id.content);
        if (rootView != null) {
            ViewCompat.setOnApplyWindowInsetsListener(rootView, (v, windowInsets) -> {
                Insets sysBars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                );
                Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
                int bottom = Math.max(sysBars.bottom, ime.bottom);
                v.setPadding(sysBars.left, sysBars.top, sysBars.right, bottom);
                return WindowInsetsCompat.CONSUMED;
            });
            ViewCompat.requestApplyInsets(rootView);
        }

        handleOpenViewIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleOpenViewIntent(intent);
    }

    @Override
    public void onResume() {
        super.onResume();
        if (pendingOpenSchedule) {
            pendingOpenSchedule = false;
            dispatchOpenScheduleToWeb();
        }
    }

    private void handleOpenViewIntent(Intent intent) {
        if (intent == null) return;
        String openView = intent.getStringExtra("open_view");
        if ("schedule".equals(openView)) {
            pendingOpenSchedule = true;
            dispatchOpenScheduleToWeb();
        }
    }

    private void dispatchOpenScheduleToWeb() {
        try {
            if (getBridge() != null && getBridge().getWebView() != null) {
                getBridge().getWebView().postDelayed(() -> {
                    try {
                        getBridge().eval("if (window.__YKB_OPEN_SCHEDULE__) { window.__YKB_OPEN_SCHEDULE__(); } else { window.location.hash = '#schedule'; }", null);
                    } catch (Exception ignored) {}
                }, 400);
            }
        } catch (Exception ignored) {}
    }
}
