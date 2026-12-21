package app.snowphone.sense;

import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.UriPermission;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import java.io.IOException;
import java.io.InputStream;
import java.util.Collections;
import java.util.List;
import org.json.JSONObject;

/** Grants read-only access to one local document, never the bridge's account or directory. */
final class XiaomiSource {
    private static final String URI = "state_uri";
    private static final String STATUS = "state_status";
    private static final int READ = Intent.FLAG_GRANT_READ_URI_PERMISSION;

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences("xiaomi_source", Context.MODE_PRIVATE);
    }

    static Intent choose() {
        return new Intent(Intent.ACTION_OPEN_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType("*/*")
                .putExtra(Intent.EXTRA_LOCAL_ONLY, true)
                .addFlags(READ | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
    }

    static String status(Context context) {
        return prefs(context).getString(STATUS, "未连接");
    }

    // A failed native sign-in leaves the selected document untouched.
    static boolean authorized(Context context) {
        if (MiSync.enabled(context)) return MiSync.authorized(context);
        String current = prefs(context).getString(URI, null);
        if (current == null) return false;
        try {
            for (UriPermission p : context.getContentResolver().getPersistedUriPermissions()) {
                if (p.isReadPermission() && current.equals(p.getUri().toString())) return true;
            }
        } catch (SecurityException ignored) {
            return false;
        }
        return false;
    }

    private static List<JSONObject> read(ContentResolver resolver, Uri uri) throws IOException {
        try (InputStream stream = resolver.openInputStream(uri)) {
            if (stream == null) throw new IOException("文件暂时不可用");
            return XiaomiSnapshot.read(stream, System.currentTimeMillis());
        }
    }

    static synchronized void connect(Context context, Intent result) {
        Uri uri = result == null ? null : result.getData();
        if (uri == null || !ContentResolver.SCHEME_CONTENT.equals(uri.getScheme()))
            throw new IllegalArgumentException("请选择本机的 state.json");
        ContentResolver resolver = context.getContentResolver();
        SharedPreferences saved = prefs(context);
        String old = saved.getString(URI, null);
        List<JSONObject> rows;
        try {
            try (Cursor c = resolver.query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
                if (c == null || !c.moveToFirst() || !"state.json".equals(c.getString(0)))
                    throw new IOException("文件名不符");
            }
            rows = read(resolver, uri);
            resolver.takePersistableUriPermission(uri, READ);
        } catch (IOException | RuntimeException error) {
            throw new IllegalArgumentException("无法连接。请从本机 body-sense-bridge 文件夹选择有效的 state.json");
        }
        saved.edit().putString(URI, uri.toString()).putString(STATUS, describe(rows)).apply();
        if (old != null && !old.equals(uri.toString())) release(resolver, old);
    }

    private static String describe(List<JSONObject> rows) {
        return rows.isEmpty() ? "已连接，近 24 小时暂无可用记录" : "已连接，读到 " + rows.size() + " 组记录";
    }

    static List<JSONObject> collect(Context context) {
        if (MiSync.enabled(context)) return MiSync.collect(context);
        SharedPreferences saved = prefs(context);
        String current = saved.getString(URI, null);
        if (current == null) return Collections.emptyList();
        if (!authorized(context)) {
            synchronized (XiaomiSource.class) {
                if (current.equals(saved.getString(URI, null)))
                    saved.edit().putString(STATUS, "文件授权失效，请重新选择 state.json").apply();
            }
            return Collections.emptyList();
        }
        List<JSONObject> rows;
        String status;
        try {
            rows = read(context.getContentResolver(), Uri.parse(current));
            status = describe(rows);
        } catch (IOException | RuntimeException error) {
            // The writer can briefly truncate the file in place. Retry at the next sync.
            rows = Collections.emptyList();
            status = "读取失败，稍后重试。若持续失败请重新选择 state.json";
        }
        synchronized (XiaomiSource.class) {
            if (!current.equals(saved.getString(URI, null))) return Collections.emptyList();
            saved.edit().putString(STATUS, status).apply();
            return rows;
        }
    }

    static synchronized void disconnect(Context context) {
        SharedPreferences saved = prefs(context);
        String old = saved.getString(URI, null);
        saved.edit().clear().apply();
        if (old != null) release(context.getContentResolver(), old);
    }

    private static void release(ContentResolver resolver, String saved) {
        try {
            resolver.releasePersistableUriPermission(Uri.parse(saved), READ);
        } catch (SecurityException ignored) {
            // Already revoked by the user or the provider.
        }
    }
}
