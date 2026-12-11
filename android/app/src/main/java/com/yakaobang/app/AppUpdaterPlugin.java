package com.yakaobang.app;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {
    private static final String APK_NAME = "yakaobang_update.apk";

    @PluginMethod
    public void cleanupCachedApk(PluginCall call) {
        boolean deleted = false;
        try {
            File apk = new File(getContext().getCacheDir(), APK_NAME);
            if (apk.exists()) deleted = apk.delete();
            File tmp = new File(getContext().getCacheDir(), APK_NAME + ".tmp");
            if (tmp.exists()) tmp.delete();
        } catch (Exception ignored) {}
        JSObject ret = new JSObject();
        ret.put("deleted", deleted);
        call.resolve(ret);
    }

    @PluginMethod
    public void installCachedApk(PluginCall call) {
        File apk = new File(getContext().getCacheDir(), APK_NAME);
        if (!apk.exists()) {
            call.reject("未找到已下载的安装包，请重新下载");
            return;
        }
        launchInstaller(apk, call);
    }

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        String rawUrl = call.getString("url", "");
        if (rawUrl == null || rawUrl.trim().isEmpty()) {
            call.reject("缺少下载链接");
            return;
        }
        final String startUrl = rawUrl.trim();
        new Thread(() -> {
            HttpURLConnection conn = null;
            File tmpFile = new File(getContext().getCacheDir(), APK_NAME + ".tmp");
            File apkFile = new File(getContext().getCacheDir(), APK_NAME);
            try {
                if (tmpFile.exists()) tmpFile.delete();
                String currentUrl = startUrl;
                int redirects = 0;
                while (redirects < 8) {
                    conn = (HttpURLConnection) new URL(currentUrl).openConnection();
                    conn.setInstanceFollowRedirects(false);
                    conn.setConnectTimeout(15000);
                    conn.setReadTimeout(30000);
                    conn.setRequestProperty("User-Agent", "YaKaoBang-Android");
                    int code = conn.getResponseCode();
                    if (code == HttpURLConnection.HTTP_MOVED_PERM
                            || code == HttpURLConnection.HTTP_MOVED_TEMP
                            || code == HttpURLConnection.HTTP_SEE_OTHER
                            || code == 307 || code == 308) {
                        String loc = conn.getHeaderField("Location");
                        conn.disconnect();
                        if (loc == null || loc.isEmpty()) throw new Exception("重定向地址为空");
                        currentUrl = new URL(new URL(currentUrl), loc).toString();
                        redirects++;
                        continue;
                    }
                    if (code != HttpURLConnection.HTTP_OK) {
                        throw new Exception("HTTP " + code);
                    }
                    break;
                }

                long total = Build.VERSION.SDK_INT >= Build.VERSION_CODES.N
                        ? conn.getContentLengthLong()
                        : conn.getContentLength();
                long loaded = 0;
                long lastEmit = 0;
                try (InputStream in = conn.getInputStream();
                     FileOutputStream out = new FileOutputStream(tmpFile)) {
                    byte[] buf = new byte[16384];
                    int n;
                    while ((n = in.read(buf)) != -1) {
                        out.write(buf, 0, n);
                        loaded += n;
                        long now = System.currentTimeMillis();
                        if (now - lastEmit >= 150) {
                            lastEmit = now;
                            JSObject prog = new JSObject();
                            prog.put("loaded", loaded);
                            prog.put("total", total);
                            prog.put("pct", total > 0 ? (int) Math.min(99, (loaded * 100L) / total) : -1);
                            notifyListeners("downloadProgress", prog);
                        }
                    }
                    out.flush();
                }

                if (apkFile.exists()) apkFile.delete();
                if (!tmpFile.renameTo(apkFile)) {
                    throw new Exception("保存安装包失败");
                }
                JSObject doneProg = new JSObject();
                doneProg.put("loaded", loaded);
                doneProg.put("total", total > 0 ? total : loaded);
                doneProg.put("pct", 100);
                notifyListeners("downloadProgress", doneProg);

                if (getActivity() != null) {
                    getActivity().runOnUiThread(() -> launchInstaller(apkFile, call));
                } else {
                    launchInstaller(apkFile, call);
                }
            } catch (Exception e) {
                try { if (tmpFile.exists()) tmpFile.delete(); } catch (Exception ignored) {}
                call.reject("下载失败：" + (e.getMessage() != null ? e.getMessage() : "网络异常"));
            } finally {
                if (conn != null) conn.disconnect();
            }
        }).start();
    }

    private void launchInstaller(File apkFile, PluginCall call) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    && !getContext().getPackageManager().canRequestPackageInstalls()) {
                Intent permIntent = new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + getContext().getPackageName())
                );
                permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(permIntent);
                JSObject ret = new JSObject();
                ret.put("status", "need_permission");
                call.resolve(ret);
                return;
            }

            Uri apkUri = FileProvider.getUriForFile(
                    getContext(),
                    getContext().getPackageName() + ".fileprovider",
                    apkFile
            );
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(apkUri, "application/vnd.android.package-archive");
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("status", "installing");
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("拉起安装器失败：" + (e.getMessage() != null ? e.getMessage() : "未知错误"));
        }
    }
}
