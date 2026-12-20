package com.yakaobang.app;

import android.accessibilityservice.AccessibilityService;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import java.util.List;
import java.util.Set;

public class FocusAccessibilityService extends AccessibilityService {
    private static final String[] URL_BAR_IDS = new String[] {
        "com.android.chrome:id/url_bar",
        "com.microsoft.emmx:id/url_bar",
        "mark.via:id/url_bar",
        "mark.via.gp:id/url_bar",
        "com.quark.browser:id/url_text",
        "com.quark.browser:id/url_bar",
        "com.sec.android.app.sbrowser:id/location_bar_edit_text",
        "org.mozilla.firefox:id/mozac_browser_toolbar_url_view",
        "com.android.browser:id/url",
        "com.tencent.mtt:id/search_bar_text",
        "com.UCMobile:id/address_bar"
    };

    private long lastCheckTs = 0L;

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        if (event == null || !FocusMonitorService.isRunning) return;
        Set<String> allowedDomains = FocusMonitorService.allowedDomains;
        if (allowedDomains == null || allowedDomains.isEmpty()) return;

        CharSequence pkgCs = event.getPackageName();
        if (pkgCs == null) return;
        String pkg = pkgCs.toString();

        if (!FocusMonitorService.allowedPackages.contains(pkg)) return;

        long now = System.currentTimeMillis();
        if (now - lastCheckTs < 600) return;
        lastCheckTs = now;

        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return;

        String rawUrl = null;
        try {
            for (String id : URL_BAR_IDS) {
                List<AccessibilityNodeInfo> nodes = root.findAccessibilityNodeInfosByViewId(id);
                if (nodes != null && !nodes.isEmpty()) {
                    CharSequence text = nodes.get(0).getText();
                    if (text != null && text.length() > 0) {
                        rawUrl = text.toString();
                        break;
                    }
                }
            }
        } catch (Exception ignored) {}

        if (rawUrl == null || rawUrl.trim().isEmpty()) return;
        String candidate = rawUrl.trim();
        if (!candidate.contains(".") || candidate.contains(" ")) return;

        String domain = FocusMonitorService.normalizeDomain(candidate);
        if (domain.isEmpty()) return;

        if (!isDomainAllowed(domain, allowedDomains)) {
            FocusMonitorService.triggerDomainBlock(this, domain);
        }
    }

    private boolean isDomainAllowed(String current, Set<String> allowed) {
        for (String a : allowed) {
            if (a == null || a.isEmpty()) continue;
            if (current.equals(a) || current.endsWith("." + a)) {
                return true;
            }
        }
        return false;
    }

    @Override
    public void onInterrupt() {}
}
