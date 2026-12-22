package com.yakaobang.app;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSArray;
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
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import org.json.JSONException;

@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {
    private static final String APK_NAME = "yakaobang_update.apk";
    private static final String[] GH_MIRROR_PREFIXES = new String[] {
        "https://ghfast.top/",
        "https://gh-proxy.com/",
        "https://ghproxy.net/"
    };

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

    private List<String> buildCandidateUrls(String rawUrl, JSArray extraUrls) {
        Set<String> candidates = new LinkedHashSet<>();
        if (extraUrls != null) {
            for (int i = 0; i < extraUrls.length(); i++) {
                try {
                    String u = extraUrls.getString(i);
                    if (u != null && !u.trim().isEmpty()) {
                        candidates.add(u.trim());
                    }
                } catch (JSONException ignored) {}
            }
        }
        if (rawUrl != null && !rawUrl.trim().isEmpty()) {
            String base = rawUrl.trim();
            if (base.startsWith("https://github.com/")) {
                // Prioritize domestic acceleration mirrors first so users without VPN don't stall,
                // then fall back to direct GitHub Releases URL.
                for (String prefix : GH_MIRROR_PREFIXES) {
                    candidates.add(prefix + base);
                }
                candidates.add(base);
            } else {
                candidates.add(base);
            }
        }
        return new ArrayList<>(candidates);
    }

    private String labelForUrl(String url, int idx, int total) {
        if (url.contains("ghfast.top")) return "国内加速 1 (" + (idx + 1) + "/" + total + ")";
        if (url.contains("gh-proxy.com")) return "国内加速 2 (" + (idx + 1) + "/" + total + ")";
        if (url.contains("ghproxy.net")) return "国内加速 3 (" + (idx + 1) + "/" + total + ")";
        if (url.startsWith("https://github.com/")) return "GitHub 直连 (" + (idx + 1) + "/" + total + ")";
        return "路线 " + (idx + 1) + "/" + total;
    }

    private HttpURLConnection openWithRedirects(String startUrl, int connectTimeoutMs, int readTimeoutMs) throws Exception {
        String currentUrl = startUrl;
        int redirects = 0;
        while (redirects < 8) {
            HttpURLConnection conn = (HttpURLConnection) new URL(currentUrl).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(connectTimeoutMs);
            conn.setReadTimeout(readTimeoutMs);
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
                conn.disconnect();
                throw new Exception("HTTP " + code);
            }
            return conn;
        }
        throw new Exception("重定向次数过多");
    }

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        String rawUrl = call.getString("url", "");
        JSArray extraUrls = call.getArray("urls", null);
        final List<String> candidates = buildCandidateUrls(rawUrl, extraUrls);
        if (candidates.isEmpty()) {
            call.reject("缺少下载链接");
            return;
        }
        new Thread(() -> {
            File tmpFile = new File(getContext().getCacheDir(), APK_NAME + ".tmp");
            File apkFile = new File(getContext().getCacheDir(), APK_NAME);
            String lastError = "网络异常";
            boolean downloaded = false;

            for (int i = 0; i < candidates.size(); i++) {
                String targetUrl = candidates.get(i);
                String routeLabel = labelForUrl(targetUrl, i, candidates.size());
                HttpURLConnection conn = null;
                try {
                    if (tmpFile.exists()) tmpFile.delete();
                    JSObject switchProg = new JSObject();
                    switchProg.put("loaded", 0);
                    switchProg.put("total", -1);
                    switchProg.put("pct", 0);
                    switchProg.put("source", routeLabel);
                    switchProg.put("statusText", "正在连接 " + routeLabel + "...");
                    notifyListeners("downloadProgress", switchProg);

                    conn = openWithRedirects(targetUrl, 8000, 30000);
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
                                prog.put("source", routeLabel);
                                notifyListeners("downloadProgress", prog);
                            }
                        }
                        out.flush();
                    }

                    // Basic sanity check: valid APK should be > 100 KB (avoid saving proxy HTML error pages)
                    if (loaded < 102400L) {
                        throw new Exception("返回文件过小，可能为异常页面");
                    }
                    if (apkFile.exists()) apkFile.delete();
                    if (!tmpFile.renameTo(apkFile)) {
                        throw new Exception("保存安装包失败");
                    }
                    JSObject doneProg = new JSObject();
                    doneProg.put("loaded", loaded);
                    doneProg.put("total", total > 0 ? total : loaded);
                    doneProg.put("pct", 100);
                    doneProg.put("source", routeLabel);
                    notifyListeners("downloadProgress", doneProg);
                    downloaded = true;
                    break;
                } catch (Exception e) {
                    lastError = routeLabel + "：" + (e.getMessage() != null ? e.getMessage() : "超时");
                    try { if (tmpFile.exists()) tmpFile.delete(); } catch (Exception ignored) {}
                } finally {
                    if (conn != null) conn.disconnect();
                }
            }

            if (!downloaded) {
                call.reject("所有下载线路均失败（最后错误：" + lastError + "）");
                return;
            }

            if (getActivity() != null) {
                getActivity().runOnUiThread(() -> launchInstaller(apkFile, call));
            } else {
                launchInstaller(apkFile, call);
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
