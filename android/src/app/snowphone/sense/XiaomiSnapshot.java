package app.snowphone.sense;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.time.DateTimeException;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.json.JSONTokener;

/** Whitelists observations from body-sense-bridge state.json schema 2. No account access. */
final class XiaomiSnapshot {
    private static final int MAX_BYTES = 512 * 1024;
    private final long now;
    private final OffsetDateTime updated;
    private final Map<String, JSONObject> rows = new HashMap<>();

    private XiaomiSnapshot(long now, OffsetDateTime updated) {
        this.now = now;
        this.updated = updated;
    }

    static List<JSONObject> read(InputStream input, long now) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        int count;
        while ((count = input.read(buffer)) != -1) {
            if (bytes.size() + count > MAX_BYTES) throw new IOException("状态文件过大");
            bytes.write(buffer, 0, count);
        }
        try {
            String json = new String(bytes.toByteArray(), StandardCharsets.UTF_8);
            checkNesting(json);
            JSONTokener parser = new JSONTokener(json);
            Object value = parser.nextValue();
            if (!(value instanceof JSONObject) || parser.nextClean() != 0) throw new IOException("状态格式不符");
            JSONObject state = (JSONObject) value;
            if (!Integer.valueOf(2).equals(state.opt("schema")) || !"body-sense-bridge".equals(state.opt("source")))
                throw new IOException("状态来源或版本不符");
            OffsetDateTime updated = OffsetDateTime.parse(state.getString("updated_at"));
            if (!Rules.fresh(updated.toInstant().toEpochMilli(), now)) return Collections.emptyList();
            return new XiaomiSnapshot(now, updated).extract(state);
        } catch (JSONException | DateTimeException | ArithmeticException e) {
            throw new IOException("状态文件格式不符");
        }
    }

    // Android's recursive JSONTokener has no nesting limit. The bridge emits standard JSON.
    static void checkNesting(String json) throws IOException {
        boolean quoted = false;
        int depth = 0;
        for (int i = 0; i < json.length(); i++) {
            char c = json.charAt(i);
            if (quoted && c == '\\') i++;
            else if (c == '"') quoted = !quoted;
            else if (!quoted) {
                if (c == '[' || c == '{') depth++;
                if (c == ']' || c == '}') depth--;
                if (depth < 0 || depth > 32 || c == '#' || c == '/' || c == '\'' || c == 0)
                    throw new IOException("状态文件格式不符");
            }
        }
        if (quoted || depth != 0) throw new IOException("状态文件未写完");
    }

    // Never substitute the time of upload for missing, future or outdated observations.
    private long time(JSONObject item, String field) {
        String value = item.optString(field, "").replace(' ', 'T');
        try {
            OffsetDateTime measured;
            try {
                measured = OffsetDateTime.parse(value);
            } catch (DateTimeException noOffset) {
                measured = LocalDateTime.parse(value).atOffset(updated.getOffset());
            }
            long at = measured.toInstant().toEpochMilli();
            return Rules.fresh(at, now) && !measured.isAfter(updated) ? at : 0;
        } catch (DateTimeException | ArithmeticException invalid) {
            return 0;
        }
    }

    private static Number number(JSONObject item, String field, int min, int max) {
        Object v = item == null ? null : item.opt(field);
        if (!(v instanceof Number)) return null;
        double x = ((Number) v).doubleValue();
        return x >= min && x <= max ? (Number) v : null;
    }

    private void add(String kind, long at, JSONObject data) throws JSONException {
        if (at == 0 || data.length() == 0) return;
        String key = kind + ":" + at;
        JSONObject row = rows.get(key);
        if (row == null) {
            rows.put(key, new JSONObject().put("source", "xiaomi").put("kind", kind)
                    .put("at", at).put("data", data));
        } else {
            for (Iterator<?> it = data.keys(); it.hasNext();) {
                String field = (String) it.next();
                row.getJSONObject("data").put(field, data.get(field));
            }
        }
    }

    private void metric(JSONObject item, String key, String field, int min, int max) throws JSONException {
        if (item != null) add("body", time(item, "timestamp"),
                new JSONObject().put(field, number(item, key, min, max)));
    }

    private void sleep(JSONObject item) throws JSONException {
        if (item == null) return;
        long end = time(item, "end_at");
        long start = time(item, "start_at");
        if (end == 0 || start > end) return;
        Number minutes = number(item, "time_asleep_minutes", 0, 1440);
        if (minutes == null) minutes = number(item, "duration_minutes", 0, 1440);
        JSONObject data = new JSONObject().put("sleepMinutes", minutes)
                .put("sleepScore", number(item, "sleep_score", 0, 100));
        if (start > 0) data.put("sleepStart", start);
        if (data.length() > 0) add("sleep", end, data.put("sleepEnd", end));
        JSONObject process = item.optJSONObject("process");
        // Nightly HRV is an aggregate ending at wake time, not a live measurement.
        if (process != null) add("body", end, new JSONObject()
                .put("hrv", number(process.optJSONObject("hrv"), "avg", 0, 2000)));
    }

    private void sessions(JSONArray list, boolean nap) throws JSONException {
        if (list == null) return;
        for (int i = 0; i < list.length(); i++) {
            JSONObject item = list.optJSONObject(i);
            if (item == null) continue;
            long end = time(item, "end_at");
            if (nap) {
                add("sleep", end, new JSONObject().put("napMinutes", number(item, "minutes", 0, 1440)));
            } else {
                JSONObject data = new JSONObject().put("workoutMinutes", number(item, "duration_minutes", 0, 1440));
                Object raw = item.opt("activity_type");
                String type = raw instanceof String ? ((String) raw).trim() : "";
                if (type.length() <= 80 && type.matches("[\\p{L}\\p{N} _-]+"))
                    data.put("workout", type);
                add("activity", end, data);
            }
        }
    }

    private List<JSONObject> extract(JSONObject state) throws JSONException {
        metric(state.optJSONObject("heart_rate"), "bpm", "heartRate", 1, 300);
        metric(state.optJSONObject("spo2"), "value", "spo2", 0, 100);
        metric(state.optJSONObject("stress"), "value", "stress", 0, 100);
        sleep(state.optJSONObject("sleep_last_night"));
        sessions(state.optJSONArray("naps_today"), true);
        sessions(state.optJSONArray("workouts_today"), false);
        JSONObject daily = state.optJSONObject("today_activity");
        // Daily totals have a date, not individual event times. Timestamp the summary at sync.
        if (daily != null && updated.toLocalDate().toString().equals(daily.opt("date"))) {
            Number steps = number(daily, "steps", 0, 200000);
            if (steps != null && steps.doubleValue() != steps.intValue()) steps = null;
            add("activity", updated.toInstant().toEpochMilli(), new JSONObject()
                    .put("steps", steps)
                    .put("distanceMeters", number(daily, "distance_m", 0, 1000000))
                    .put("calories", number(daily, "active_kcal", 0, 100000)));
        }
        List<JSONObject> results = new ArrayList<>(rows.values());
        results.sort((a, b) -> Long.compare(b.optLong("at"), a.optLong("at")));
        return results.subList(0, Math.min(64, results.size()));
    }
}
