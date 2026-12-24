package com.studielasare.lectorai;

import android.content.Context;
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
import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

@CapacitorPlugin(name = "LectorUpdater")
public class LectorUpdaterPlugin extends Plugin {
    private static final int MAX_REDIRECTS = 5;
    private static final int CONNECT_TIMEOUT_MS = 15000;
    private static final int READ_TIMEOUT_MS = 30000;
    private static final ExecutorService DOWNLOAD_EXECUTOR = Executors.newSingleThreadExecutor();
    private final AtomicBoolean isDownloading = new AtomicBoolean(false);
    private final AtomicBoolean cancelRequested = new AtomicBoolean(false);

    @PluginMethod
    public void canRequestPackageInstalls(PluginCall call) {
        JSObject result = new JSObject();
        result.put("granted", hasInstallPermission());
        call.resolve(result);
    }

    @PluginMethod
    public void openInstallPermissionSettings(PluginCall call) {
        try {
            Context ctx = getContext();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Intent intent = new Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + ctx.getPackageName())
                );
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(intent);
            }
            call.resolve();
        } catch (Exception ex) {
            call.reject("Could not open install permission settings: " + ex.getMessage(), ex);
        }
    }

    @PluginMethod
    public void cancelDownload(PluginCall call) {
        cancelRequested.set(true);
        call.resolve();
    }

    @PluginMethod
    public void downloadAndInstallApk(PluginCall call) {
        final String rawUrl = call.getString("url", "");
        final String rawFileName = call.getString("fileName", "Lector-update.apk");

        if (rawUrl == null || !rawUrl.toLowerCase().startsWith("https://")) {
            call.reject("Invalid APK download URL (must use HTTPS).");
            return;
        }

        if (!hasInstallPermission()) {
            JSObject result = new JSObject();
            result.put("started", false);
            result.put("needsPermission", true);
            call.resolve(result);
            return;
        }

        if (!isDownloading.compareAndSet(false, true)) {
            call.reject("An update download is already in progress.");
            return;
        }
        cancelRequested.set(false);

        final String safeFileName = sanitizeApkFileName(rawFileName);
        final Context ctx = getContext().getApplicationContext();

        DOWNLOAD_EXECUTOR.execute(() -> {
            File targetFile = new File(ctx.getCacheDir(), safeFileName);
            File tempFile = new File(ctx.getCacheDir(), safeFileName + ".part");
            HttpURLConnection conn = null;

            try {
                if (tempFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    tempFile.delete();
                }

                if (cancelRequested.get()) {
                    JSObject result = new JSObject();
                    result.put("started", false);
                    result.put("needsPermission", false);
                    result.put("cancelled", true);
                    call.resolve(result);
                    return;
                }

                conn = openHttpsConnectionFollowingRedirects(rawUrl);
                int status = conn.getResponseCode();
                if (status < 200 || status >= 300) {
                    throw new IOException("Server returned HTTP " + status);
                }

                long totalBytes = conn.getContentLengthLong();
                long downloadedBytes = 0;
                int lastReportedPct = -1;

                emitProgress(0, 0, totalBytes);

                try (
                    InputStream in = new BufferedInputStream(conn.getInputStream());
                    FileOutputStream out = new FileOutputStream(tempFile)
                ) {
                    byte[] buffer = new byte[16 * 1024];
                    int read;
                    while ((read = in.read(buffer)) != -1) {
                        if (cancelRequested.get()) {
                            break;
                        }
                        out.write(buffer, 0, read);
                        downloadedBytes += read;
                        int pct = totalBytes > 0
                            ? (int) Math.min(100, Math.round((downloadedBytes * 100.0) / totalBytes))
                            : -1;
                        if (pct == -1) {
                            if (downloadedBytes % (256 * 1024) < buffer.length) {
                                emitProgress(-1, downloadedBytes, totalBytes);
                            }
                        } else if (pct >= lastReportedPct + 2 || pct == 100) {
                            lastReportedPct = pct;
                            emitProgress(pct, downloadedBytes, totalBytes);
                        }
                    }
                    out.flush();
                }

                if (cancelRequested.get()) {
                    if (tempFile.exists()) {
                        //noinspection ResultOfMethodCallIgnored
                        tempFile.delete();
                    }
                    JSObject result = new JSObject();
                    result.put("started", false);
                    result.put("needsPermission", false);
                    result.put("cancelled", true);
                    call.resolve(result);
                    return;
                }

                if (downloadedBytes <= 0) {
                    throw new IOException("Downloaded APK file is empty.");
                }

                if (targetFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    targetFile.delete();
                }
                if (!tempFile.renameTo(targetFile)) {
                    throw new IOException("Could not finalize downloaded APK file.");
                }

                emitProgress(100, downloadedBytes, totalBytes > 0 ? totalBytes : downloadedBytes);
                launchApkInstaller(ctx, targetFile);

                JSObject result = new JSObject();
                result.put("started", true);
                result.put("needsPermission", false);
                call.resolve(result);
            } catch (Exception ex) {
                if (tempFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    tempFile.delete();
                }
                call.reject("APK update failed: " + ex.getMessage(), ex);
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
                isDownloading.set(false);
            }
        });
    }

    private boolean hasInstallPermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            return getContext().getPackageManager().canRequestPackageInstalls();
        }
        return true;
    }

    private String sanitizeApkFileName(String name) {
        String base = (name == null ? "Lector-update.apk" : name)
            .replaceAll("[^a-zA-Z0-9._-]", "_");
        if (base.isEmpty() || base.equals(".") || base.equals("..")) {
            base = "Lector-update.apk";
        }
        if (!base.toLowerCase().endsWith(".apk")) {
            base = base + ".apk";
        }
        return base;
    }

    private HttpURLConnection openHttpsConnectionFollowingRedirects(String initialUrl)
        throws IOException {
        String currentUrl = initialUrl;
        for (int attempt = 0; attempt <= MAX_REDIRECTS; attempt++) {
            URL url = new URL(currentUrl);
            if (!"https".equalsIgnoreCase(url.getProtocol())) {
                throw new IOException("Refused non-HTTPS redirect.");
            }
            HttpURLConnection conn = (HttpURLConnection) url.openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
            conn.setReadTimeout(READ_TIMEOUT_MS);
            conn.setRequestProperty("Accept", "application/octet-stream");
            conn.setRequestProperty("User-Agent", "Lector-Android-Updater");
            conn.connect();

            int code = conn.getResponseCode();
            if (
                code == HttpURLConnection.HTTP_MOVED_PERM ||
                code == HttpURLConnection.HTTP_MOVED_TEMP ||
                code == HttpURLConnection.HTTP_SEE_OTHER ||
                code == 307 ||
                code == 308
            ) {
                String location = conn.getHeaderField("Location");
                conn.disconnect();
                if (location == null || location.trim().isEmpty()) {
                    throw new IOException("Redirect response missing Location header.");
                }
                URL next = new URL(url, location.trim());
                currentUrl = next.toString();
                continue;
            }
            return conn;
        }
        throw new IOException("Too many redirects while downloading APK.");
    }

    private void emitProgress(int progress, long downloadedBytes, long totalBytes) {
        JSObject payload = new JSObject();
        payload.put("progress", progress);
        payload.put("downloadedBytes", downloadedBytes);
        payload.put("totalBytes", totalBytes);
        notifyListeners("downloadProgress", payload);
    }

    private void launchApkInstaller(Context ctx, File apkFile) {
        Uri apkUri = FileProvider.getUriForFile(
            ctx,
            ctx.getPackageName() + ".fileprovider",
            apkFile
        );
        Intent installIntent = new Intent(Intent.ACTION_VIEW);
        installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
        installIntent.addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK
        );
        ctx.startActivity(installIntent);
    }
}
