package com.picsew.web;

import android.app.Activity;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.Toast;

import com.getcapacitor.BridgeActivity;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import org.json.JSONObject;
import org.json.JSONArray;
import java.io.InputStream;
import java.io.ByteArrayOutputStream;
import java.util.ArrayList;
import java.util.UUID;

/**
 * Save exports on Android 7+ without legacy broad storage permissions.
 * Android 10+ uses MediaStore Downloads; Android 7-9 opens SAF document picker.
 */
public class MainActivity extends BridgeActivity {
    private static final int CREATE_DOCUMENT_REQUEST = 7451;
    private static final int MAX_ENCODED_LENGTH = 64 * 1024 * 1024;
    private static final int BASE64_CHUNK_SIZE = 64 * 1024; // divisible by 4
    private static final String EXPORT_PREFS = "picsew-legacy-export";
    private static final String KEY_REQUEST_ID = "requestId";
    private static final String KEY_NAME = "name";
    private static final String KEY_MIME = "mime";
    private static final String KEY_TEMP_PATH = "tempPath";
    private static final String KEY_DESTINATION = "destination";

    // Only touched on the main thread. At most one pending Android 7-9 SAF request.
    private final Object legacyLock = new Object();
    private boolean legacyStarting;
    private File pendingLegacyTemp;
    private String pendingLegacyName;
    private String pendingLegacyMime;
    private String pendingLegacyRequestId;
    private Uri pendingLegacyDestination;
    private final ArrayList<SharedBatch> sharedBatches = new ArrayList<>();

    private static class SharedBatch {
        final String id = UUID.randomUUID().toString();
        final ArrayList<Uri> uris = new ArrayList<>();
        int receivedCount;
        int truncatedCount;
        int unreadableCount;
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        restoreLegacyPending();
        WebView webView = getBridge().getWebView();
        captureSharedIntent(getIntent());
        webView.addJavascriptInterface(new Object() {
            @JavascriptInterface
            public String listSharedImages() {
                JSONArray result = new JSONArray();
                synchronized (sharedBatches) {
                    int globalIndex = 0;
                    for (SharedBatch batch : sharedBatches) {
                        if (batch.uris.isEmpty()) {
                            try {
                                JSONObject file = new JSONObject();
                                file.put("batchId", batch.id);
                                file.put("index", -1);
                                file.put("batchIndex", -1);
                                file.put("mime", "application/octet-stream");
                                file.put("empty", true);
                                file.put("receivedCount", batch.receivedCount);
                                file.put("truncatedCount", batch.truncatedCount);
                                file.put("unreadableCount", batch.unreadableCount);
                                result.put(file);
                            } catch (Exception ignored) { }
                            continue;
                        }
                        for (int i = 0; i < batch.uris.size(); i++) {
                            try {
                                JSONObject file = new JSONObject();
                                file.put("batchId", batch.id);
                                file.put("index", globalIndex++);
                                file.put("batchIndex", i);
                                file.put("mime", getContentResolver().getType(batch.uris.get(i)));
                                file.put("receivedCount", batch.receivedCount);
                                file.put("truncatedCount", batch.truncatedCount);
                                file.put("unreadableCount", batch.unreadableCount);
                                result.put(file);
                            } catch (Exception ignored) { }
                        }
                    }
                }
                return result.toString();
            }
            @JavascriptInterface
            public String readSharedImage(int index) {
                return readSharedUri(findSharedUriByGlobalIndex(index));
            }
            @JavascriptInterface
            public String readSharedBatchImage(String batchId, int index) {
                final Uri uri;
                synchronized (sharedBatches) {
                    SharedBatch batch = findSharedBatch(batchId);
                    if (batch == null || index < 0 || index >= batch.uris.size()) return "";
                    uri = batch.uris.get(index);
                }
                return readSharedUri(uri);
            }
            @JavascriptInterface
            public void finishSharedImport() {
                synchronized (sharedBatches) { sharedBatches.clear(); }
            }
            @JavascriptInterface
            public void finishSharedImages(String indicesJson) {
                try {
                    JSONArray indices = new JSONArray(indicesJson);
                    ArrayList<Integer> remove = new ArrayList<>();
                    for (int i = 0; i < indices.length(); i++) remove.add(indices.getInt(i));
                    boolean removedBatch = false;
                    synchronized (sharedBatches) {
                        int globalIndex = 0;
                        for (int b = 0; b < sharedBatches.size(); b++) {
                            SharedBatch batch = sharedBatches.get(b);
                            boolean[] removeLocal = new boolean[batch.uris.size()];
                            for (int i = 0; i < batch.uris.size(); i++, globalIndex++)
                                removeLocal[i] = remove.contains(globalIndex);
                            for (int i = batch.uris.size() - 1; i >= 0; i--)
                                if (removeLocal[i]) batch.uris.remove(i);
                            if (batch.uris.isEmpty()) {
                                sharedBatches.remove(b--);
                                removedBatch = true;
                            }
                        }
                    }
                    if (removedBatch) dispatchShareReady();
                } catch (Exception ignored) { /* invalid optional cleanup hint */ }
            }
            @JavascriptInterface
            public void finishSharedBatch(String batchId, String indicesJson) {
                try {
                    JSONArray indices = new JSONArray(indicesJson);
                    boolean removedBatch = false;
                    synchronized (sharedBatches) {
                        SharedBatch batch = findSharedBatch(batchId);
                        if (batch == null) return;
                        if (indices.length() == 0) {
                            sharedBatches.remove(batch);
                            removedBatch = true;
                        } else {
                            boolean[] remove = new boolean[batch.uris.size()];
                            for (int i = 0; i < indices.length(); i++) {
                                int index = indices.getInt(i);
                                if (index >= 0 && index < remove.length) remove[index] = true;
                            }
                            for (int i = batch.uris.size() - 1; i >= 0; i--)
                                if (remove[i]) batch.uris.remove(i);
                            if (batch.uris.isEmpty()) {
                                sharedBatches.remove(batch);
                                removedBatch = true;
                            }
                        }
                    }
                    if (removedBatch) dispatchShareReady();
                } catch (Exception ignored) { /* invalid optional cleanup hint */ }
            }

            @JavascriptInterface
            public String getSaveMode() {
                return Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                        ? "media-store" : "legacy";
            }
            @JavascriptInterface
            public String getPendingSave() {
                synchronized (legacyLock) {
                    if (pendingLegacyTemp == null) return "";
                    try {
                        JSONObject detail = new JSONObject();
                        detail.put("id", pendingLegacyRequestId);
                        detail.put("name", pendingLegacyName);
                        detail.put("hasDestination", pendingLegacyDestination != null);
                        return detail.toString();
                    } catch (Exception error) {
                        return "";
                    }
                }
            }
            @JavascriptInterface
            public void discardPendingSave() {
                runOnUiThread(MainActivity.this::clearLegacyPending);
            }
            @JavascriptInterface
            public void saveBase64File(String base64Data, String mimeType, String filename) {
                saveFile(base64Data, mimeType, filename, "");
            }
            @JavascriptInterface
            public String saveFile(String base64Data, String mimeType, String filename, String requestId) {
                final String name = sanitizeFilename(filename);
                final String mime = allowedMime(mimeType);
                if (base64Data == null || base64Data.isEmpty() ||
                        base64Data.length() > MAX_ENCODED_LENGTH ||
                        (base64Data.length() % 4 != 0)) {
                    reportExport(requestId, false, false, "文件无效或过大，请尝试降低导出画质");
                    return "invalid";
                }
                if (mime == null) {
                    reportExport(requestId, false, false, "不支持的导出格式");
                    return "invalid";
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    new Thread(() -> saveWithMediaStore(base64Data, mime, name, requestId),
                            "picsew-export").start();
                    return "media-store";
                }
                runOnUiThread(() -> prepareLegacyDocumentPicker(base64Data, mime, name, requestId));
                return "legacy";
            }
        }, "AndroidApp");
        final File completedTemp;
        final Uri completedDestination;
        final String completedName;
        final String completedRequestId;
        synchronized (legacyLock) {
            completedTemp = pendingLegacyTemp;
            completedDestination = pendingLegacyDestination;
            completedName = pendingLegacyName;
            completedRequestId = pendingLegacyRequestId;
        }
        if (completedTemp != null && completedDestination != null)
            new Thread(() -> completeLegacyExport(completedTemp, completedDestination,
                    completedName, completedRequestId), "picsew-legacy-resume").start();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent); setIntent(intent); captureSharedIntent(intent);
        dispatchShareReady();
    }

    @SuppressWarnings("deprecation")
    private void captureSharedIntent(Intent intent) {
        if (intent == null || intent.getType() == null || !intent.getType().startsWith("image/")) return;
        ArrayList<Uri> uris = new ArrayList<>();
        if (Intent.ACTION_SEND.equals(intent.getAction())) {
            Uri uri = intent.getParcelableExtra(Intent.EXTRA_STREAM); if (uri != null) uris.add(uri);
        } else if (Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction())) {
            ArrayList<Uri> received = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (received != null) uris.addAll(received);
        }
        if (uris.isEmpty()) return;
        SharedBatch batch = new SharedBatch();
        batch.receivedCount = uris.size();
        for (Uri uri : uris) {
            if (uri == null) {
                batch.unreadableCount++;
                continue;
            }
            if (batch.uris.size() >= 10) {
                batch.truncatedCount++;
                continue;
            }
            try {
                String mime = getContentResolver().getType(uri);
                if ("content".equals(uri.getScheme()) && mime != null && mime.startsWith("image/"))
                    batch.uris.add(uri);
                else batch.unreadableCount++;
            } catch (SecurityException ignored) {
                batch.unreadableCount++;
            }
        }
        synchronized (sharedBatches) { sharedBatches.add(batch); }
    }

    private SharedBatch findSharedBatch(String id) {
        for (SharedBatch batch : sharedBatches) if (batch.id.equals(id)) return batch;
        return null;
    }

    private Uri findSharedUriByGlobalIndex(int index) {
        if (index < 0) return null;
        synchronized (sharedBatches) {
            int current = 0;
            for (SharedBatch batch : sharedBatches)
                for (Uri uri : batch.uris)
                    if (current++ == index) return uri;
        }
        return null;
    }

    private String readSharedUri(Uri uri) {
        if (uri == null) return "";
        try (InputStream input = getContentResolver().openInputStream(uri);
             ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            if (input == null) return "";
            byte[] buffer = new byte[16384]; int count;
            while ((count = input.read(buffer)) != -1) {
                if (output.size() + count > 20 * 1024 * 1024) return "";
                output.write(buffer, 0, count);
            }
            return Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP);
        } catch (Exception error) { return ""; }
    }

    private void dispatchShareReady() {
        getBridge().getWebView().post(() -> getBridge().getWebView().evaluateJavascript(
                "window.dispatchEvent(new Event('picsew-share-ready'));", null));
    }

    private static String allowedMime(String mime) {
        if ("image/png".equals(mime) || "image/jpeg".equals(mime) ||
                "application/pdf".equals(mime) || "application/zip".equals(mime)) {
            return mime;
        }
        return null;
    }

    private static String sanitizeFilename(String name) {
        if (name == null || name.trim().isEmpty()) return "Picsew_export";
        String safe = name.replace('/', '_').replace('\\', '_')
                .replace('\n', '_').replace('\r', '_').trim();
        if (safe.equals(".") || safe.equals("..")) return "Picsew_export";
        return safe.length() > 120 ? safe.substring(0, 120) : safe;
    }

    /** Stream chunks instead of allocating another huge decoded byte array. */
    private static void writeDecodedBase64(String data, OutputStream output) throws IOException {
        for (int start = 0; start < data.length(); start += BASE64_CHUNK_SIZE) {
            int end = Math.min(data.length(), start + BASE64_CHUNK_SIZE);
            final byte[] bytes;
            try {
                bytes = Base64.decode(data.substring(start, end), Base64.NO_WRAP);
            } catch (IllegalArgumentException e) {
                throw new IOException("Base64 解码失败", e);
            }
            output.write(bytes);
        }
        output.flush();
    }

    private void saveWithMediaStore(String base64, String mime, String name, String requestId) {
        Uri uri = null;
        try {
            ContentValues values = new ContentValues();
            values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
            values.put(MediaStore.MediaColumns.MIME_TYPE, mime);
            values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
            values.put(MediaStore.MediaColumns.IS_PENDING, 1);
            uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            if (uri == null) throw new IOException("创建下载条目失败");
            try (OutputStream out = getContentResolver().openOutputStream(uri, "w")) {
                if (out == null) throw new IOException("无法写入下载目录");
                writeDecodedBase64(base64, out);
            }
            ContentValues completed = new ContentValues();
            completed.put(MediaStore.MediaColumns.IS_PENDING, 0);
            getContentResolver().update(uri, completed, null, null);
            reportExport(requestId, true, false, "已保存到下载目录：" + name);
        } catch (Exception error) {
            if (uri != null) {
                try { getContentResolver().delete(uri, null, null); }
                catch (Exception ignored) { /* cleanup is best-effort */ }
            }
            reportExport(requestId, false, false, "文件保存失败：" + error.getMessage());
        }
    }

    private void prepareLegacyDocumentPicker(String base64, String mime, String name, String requestId) {
        synchronized (legacyLock) {
            if (pendingLegacyRequestId != null || legacyStarting) {
                reportExport(requestId, false, false, "请先完成上一个文件的保存");
                return;
            }
            legacyStarting = true;
        }
        new Thread(() -> {
            File temp = null;
            try {
                temp = File.createTempFile("picsew-export-", ".bin", getCacheDir());
                try (OutputStream out = new FileOutputStream(temp)) {
                    writeDecodedBase64(base64, out);
                }
                final File ready = temp;
                runOnUiThread(() -> {
                    synchronized (legacyLock) {
                        pendingLegacyTemp = ready;
                        pendingLegacyName = name;
                        pendingLegacyMime = mime;
                        pendingLegacyRequestId = requestId;
                        legacyStarting = false;
                        if (!persistLegacyPending()) {
                            clearLegacyPending();
                            reportExport(requestId, false, false, "无法保存待导出状态，请重试");
                            return;
                        }
                    }
                    openLegacyDocumentPicker();
                });
            } catch (Exception error) {
                if (temp != null) temp.delete();
                runOnUiThread(() -> {
                    synchronized (legacyLock) {
                        legacyStarting = false;
                        clearLegacyPending();
                    }
                    reportExport(requestId, false, false,
                            "无法准备保存文件：" + error.getMessage());
                });
            }
        }, "picsew-legacy-prepare").start();
    }

    private void openLegacyDocumentPicker() {
        final String name;
        final String mime;
        final String requestId;
        synchronized (legacyLock) {
            if (pendingLegacyTemp == null) return;
            name = pendingLegacyName;
            mime = pendingLegacyMime;
            requestId = pendingLegacyRequestId;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType(mime);
            intent.putExtra(Intent.EXTRA_TITLE, name);
            startActivityForResult(intent, CREATE_DOCUMENT_REQUEST);
        } catch (Exception error) {
            clearLegacyPending();
            reportExport(requestId, false, false, "无法打开保存窗口：" + error.getMessage());
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != CREATE_DOCUMENT_REQUEST) return;
        final File temp;
        final String name;
        final String requestId;
        final Uri destination;
        synchronized (legacyLock) {
            if (pendingLegacyTemp == null) return;
            temp = pendingLegacyTemp;
            name = pendingLegacyName;
            requestId = pendingLegacyRequestId;
            if (resultCode != Activity.RESULT_OK || data == null || data.getData() == null) {
                clearLegacyPending();
                reportExport(requestId, false, true, "已取消保存");
                return;
            }
            destination = data.getData();
            pendingLegacyDestination = destination;
            if (!persistLegacyPending()) {
                clearLegacyPending();
                reportExport(requestId, false, false, "无法保存目标位置，请重试");
                return;
            }
        }
        new Thread(() -> completeLegacyExport(temp, destination, name, requestId),
                "picsew-legacy-export").start();
    }

    private void completeLegacyExport(File temp, Uri destination, String name, String requestId) {
        try (InputStream input = new FileInputStream(temp);
             OutputStream out = getContentResolver().openOutputStream(destination, "w")) {
            if (out == null) throw new IOException("无法写入选中的位置");
            byte[] buffer = new byte[64 * 1024];
            int count;
            while ((count = input.read(buffer)) != -1) out.write(buffer, 0, count);
            out.flush();
            reportExport(requestId, true, false, "已保存：" + name);
        } catch (Exception error) {
            reportExport(requestId, false, false, "文件保存失败：" + error.getMessage());
        } finally {
            runOnUiThread(this::clearLegacyPending);
        }
    }

    private boolean persistLegacyPending() {
        SharedPreferences preferences = getSharedPreferences(EXPORT_PREFS, Context.MODE_PRIVATE);
        return preferences.edit()
                .putString(KEY_REQUEST_ID, pendingLegacyRequestId)
                .putString(KEY_NAME, pendingLegacyName)
                .putString(KEY_MIME, pendingLegacyMime)
                .putString(KEY_TEMP_PATH, pendingLegacyTemp == null ? null : pendingLegacyTemp.getAbsolutePath())
                .putString(KEY_DESTINATION, pendingLegacyDestination == null ? null : pendingLegacyDestination.toString())
                .commit();
    }

    private void restoreLegacyPending() {
        synchronized (legacyLock) {
            SharedPreferences preferences = getSharedPreferences(EXPORT_PREFS, Context.MODE_PRIVATE);
            String path = preferences.getString(KEY_TEMP_PATH, null);
            if (path == null) return;
            File temp = new File(path);
            if (!temp.isFile()) {
                preferences.edit().clear().commit();
                return;
            }
            pendingLegacyTemp = temp;
            pendingLegacyName = preferences.getString(KEY_NAME, "Picsew_export");
            pendingLegacyMime = preferences.getString(KEY_MIME, "application/octet-stream");
            pendingLegacyRequestId = preferences.getString(KEY_REQUEST_ID, "");
            String destination = preferences.getString(KEY_DESTINATION, null);
            pendingLegacyDestination = destination == null ? null : Uri.parse(destination);
        }
    }

    private void clearLegacyPending() {
        final File temp;
        synchronized (legacyLock) {
            temp = pendingLegacyTemp;
            pendingLegacyTemp = null;
            pendingLegacyName = null;
            pendingLegacyMime = null;
            pendingLegacyRequestId = null;
            pendingLegacyDestination = null;
            legacyStarting = false;
        }
        if (temp != null) temp.delete();
        getSharedPreferences(EXPORT_PREFS, Context.MODE_PRIVATE).edit().clear().commit();
    }

    private void reportExport(String id, boolean success, boolean cancelled, String message) {
        showToast(message);
        if (id == null || id.isEmpty()) return;
        try {
            JSONObject detail = new JSONObject();
            detail.put("id", id); detail.put("success", success); detail.put("cancelled", cancelled); detail.put("message", message);
            String script = "window.dispatchEvent(new CustomEvent('picsew-export-result',{detail:" + detail.toString() + "}));";
            runOnUiThread(() -> getBridge().getWebView().evaluateJavascript(script, null));
        } catch (Exception ignored) { /* toast remains available if WebView was closed */ }
    }

    private void showToast(String message) {
        runOnUiThread(() -> Toast.makeText(MainActivity.this, message, Toast.LENGTH_LONG).show());
    }
}
