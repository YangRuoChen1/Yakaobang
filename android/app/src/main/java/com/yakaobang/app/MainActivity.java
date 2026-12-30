package com.yakaobang.app;

import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.provider.OpenableColumns;
import android.view.View;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private boolean pendingOpenSchedule = false;
    private String pendingPdfUrl = null;
    private String pendingPdfName = null;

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
        if (pendingPdfUrl != null) {
            dispatchOpenPdfToWeb(pendingPdfUrl, pendingPdfName);
        }
    }

    private void handleOpenViewIntent(Intent intent) {
        if (intent == null) return;
        String openView = intent.getStringExtra("open_view");
        if ("schedule".equals(openView)) {
            pendingOpenSchedule = true;
            dispatchOpenScheduleToWeb();
        }

        String action = intent.getAction();
        Uri pdfUri = null;
        if (Intent.ACTION_VIEW.equals(action)) {
            pdfUri = intent.getData();
        } else if (Intent.ACTION_SEND.equals(action)) {
            pdfUri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
        }
        if (pdfUri != null) {
            final Uri targetUri = pdfUri;
            new Thread(() -> copyAndDispatchPdf(targetUri)).start();
        }
    }

    private String resolveDisplayName(Uri uri) {
        String name = "导入文档.pdf";
        try {
            if ("content".equals(uri.getScheme())) {
                try (Cursor cursor = getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
                    if (cursor != null && cursor.moveToFirst()) {
                        String n = cursor.getString(0);
                        if (n != null && !n.trim().isEmpty()) name = n.trim();
                    }
                }
            } else {
                String path = uri.getPath();
                if (path != null) {
                    int idx = path.lastIndexOf('/');
                    if (idx >= 0 && idx + 1 < path.length()) name = path.substring(idx + 1);
                }
            }
        } catch (Exception ignored) {}
        if (!name.toLowerCase().endsWith(".pdf")) name = name + ".pdf";
        return name;
    }

    private void copyAndDispatchPdf(Uri uri) {
        try {
            String displayName = resolveDisplayName(uri);
            File dir = new File(getCacheDir(), "incoming_pdfs");
            if (!dir.exists()) dir.mkdirs();
            File outFile = new File(dir, "incoming_" + System.currentTimeMillis() + ".pdf");
            try (InputStream in = getContentResolver().openInputStream(uri);
                 FileOutputStream out = new FileOutputStream(outFile)) {
                if (in == null) return;
                byte[] buf = new byte[16384];
                int len;
                long total = 0;
                long maxBytes = 120L * 1024L * 1024L;
                while ((len = in.read(buf)) > 0) {
                    total += len;
                    if (total > maxBytes) return;
                    out.write(buf, 0, len);
                }
            }
            String localBase = (getBridge() != null && getBridge().getLocalUrl() != null)
                ? getBridge().getLocalUrl()
                : "https://localhost";
            if (localBase.endsWith("/")) localBase = localBase.substring(0, localBase.length() - 1);
            String fileUrl = localBase + "/_capacitor_file_" + outFile.getAbsolutePath();
            pendingPdfUrl = fileUrl;
            pendingPdfName = displayName;
            runOnUiThread(() -> dispatchOpenPdfToWeb(fileUrl, displayName));
        } catch (Exception ignored) {}
    }

    private void dispatchOpenPdfToWeb(String fileUrl, String fileName) {
        try {
            if (getBridge() != null && getBridge().getWebView() != null) {
                String urlJson = JSONObject.quote(fileUrl);
                String nameJson = JSONObject.quote(fileName != null ? fileName : "导入文档.pdf");
                String js = "if (window.__YKB_OPEN_PDF__) { window.__YKB_OPEN_PDF__(" + urlJson + ", " + nameJson + "); } else { window.__YKB_PENDING_PDF__ = { fileUrl: " + urlJson + ", fileName: " + nameJson + " }; }";
                getBridge().getWebView().postDelayed(() -> {
                    try {
                        getBridge().eval(js, null);
                        pendingPdfUrl = null;
                        pendingPdfName = null;
                    } catch (Exception ignored) {}
                }, 450);
            }
        } catch (Exception ignored) {}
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
