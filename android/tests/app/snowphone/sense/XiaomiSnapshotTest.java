package app.snowphone.sense;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

/** Runs on a JVM with the Android org.json implementation. No account or network required. */
public final class XiaomiSnapshotTest {
    private static final long NOW = Instant.parse("2026-12-15T04:00:00Z").toEpochMilli();
    private static final String UPDATED = "2026-12-15T11:52:01.754311+08:00";
    private static final String TIME = "2026-12-15T11:45:00+08:00";

    private static JSONObject snapshot() throws Exception {
        return new JSONObject().put("schema", 2).put("source", "body-sense-bridge")
                .put("updated_at", UPDATED);
    }

    private static JSONObject metric(String name, Object value, String time) throws Exception {
        return new JSONObject().put(name, value).put("timestamp", time);
    }

    private static List<JSONObject> parse(String input) throws Exception {
        return XiaomiSnapshot.read(new ByteArrayInputStream(input.getBytes(StandardCharsets.UTF_8)), NOW);
    }

    private static void check(boolean value, String description) {
        if (!value) throw new AssertionError(description);
    }

    private static JSONObject data(List<JSONObject> rows, String kind, String timestamp) throws Exception {
        long at = Instant.parse(timestamp).toEpochMilli();
        for (JSONObject row : rows) {
            check(row.length() == 4 && "xiaomi".equals(row.getString("source")), "envelope");
            if (kind.equals(row.getString("kind")) && row.getLong("at") == at) return row.getJSONObject("data");
        }
        throw new AssertionError("No " + kind + " observation at " + timestamp);
    }

    private static void rejects(String value) throws Exception {
        try {
            parse(value);
            throw new AssertionError("Invalid document accepted");
        } catch (IOException expected) {
            check(!expected.getMessage().contains("unshared"), "sanitized error");
        }
    }

    public static void main(String[] args) throws Exception {
        String wake = "2026-12-15T07:00:00+08:00";
        String start = "2026-12-14T23:20:00+08:00";
        String nap = "2026-12-15T10:10:00+08:00";
        String workout = "2026-12-15T09:15:00+08:00";
        String stress = "2026-12-15T11:40:00+08:00";
        JSONObject input = snapshot()
                .put("heart_rate", metric("bpm", 72, TIME).put("today_max", 150).put("age_minutes", 1))
                .put("spo2", metric("value", 98, TIME))
                .put("stress", metric("value", 45, stress))
                .put("sleep_last_night", new JSONObject().put("start_at", start).put("end_at", wake)
                        .put("time_asleep_minutes", 430).put("duration_minutes", 460).put("sleep_score", 85)
                        .put("process", new JSONObject().put("hrv", new JSONObject().put("avg", 60))
                                .put("narrative", "unshared")))
                .put("naps_today", new JSONArray().put(new JSONObject().put("end_at", nap).put("minutes", 30)))
                .put("workouts_today", new JSONArray().put(new JSONObject().put("activity_type", "户外跑步")
                        .put("end_at", workout).put("duration_minutes", 25).put("workout_id", "unshared")))
                .put("today_activity", new JSONObject().put("date", "2026-12-15").put("steps", 5230)
                        .put("distance_m", 3921.5).put("active_kcal", 220).put("total_kcal", 1096))
                .put("recent_presence", "unshared").put("menstruation", "unshared");
        List<JSONObject> rows = parse(input.toString());
        check(rows.size() == 7 && !rows.toString().contains("unshared"), "whitelist");
        JSONObject heart = data(rows, "body", TIME);
        check(heart.length() == 2 && heart.getInt("heartRate") == 72 && heart.getInt("spo2") == 98, "heart/spo2");
        check(data(rows, "body", stress).getInt("stress") == 45, "stress time");
        check(data(rows, "body", wake).getInt("hrv") == 60, "night HRV time");
        JSONObject sleep = data(rows, "sleep", wake);
        check(sleep.getInt("sleepMinutes") == 430 && sleep.getInt("sleepScore") == 85, "actual sleep");
        check(sleep.getLong("sleepStart") == Instant.parse(start).toEpochMilli()
                && sleep.getLong("sleepEnd") == Instant.parse(wake).toEpochMilli(), "sleep interval");
        check(data(rows, "sleep", nap).getInt("napMinutes") == 30, "nap");
        JSONObject activity = data(rows, "activity", UPDATED);
        check(activity.getInt("steps") == 5230 && activity.getDouble("distanceMeters") == 3921.5
                && activity.getInt("calories") == 220, "daily totals");
        JSONObject sport = data(rows, "activity", workout);
        check("户外跑步".equals(sport.getString("workout")) && sport.getInt("workoutMinutes") == 25, "workout");

        String old = "2026-12-14T11:59:59+08:00";
        String future = "2026-12-15T13:01:00+08:00";
        JSONObject stale = snapshot().put("heart_rate", metric("bpm", 91, old))
                .put("spo2", metric("value", 96, future)).put("stress", metric("value", 3, ""))
                .put("today_activity", new JSONObject().put("date", "2026-12-14").put("steps", 6000))
                .put("sleep_last_night", new JSONObject().put("end_at", old).put("duration_minutes", 448));
        check(parse(stale.toString()).isEmpty(), "old, missing and future measurement times");
        check(parse(input.put("updated_at", old).toString()).isEmpty(), "old snapshot");
        check(parse(input.put("updated_at", future).toString()).isEmpty(), "future snapshot");

        JSONObject invalid = snapshot().put("heart_rate", metric("bpm", 301, TIME))
                .put("spo2", metric("value", 101, TIME)).put("stress", metric("value", "47", TIME))
                .put("today_activity", new JSONObject().put("steps", -1).put("distance_m", 1000001))
                .put("workouts_today", new JSONArray().put(new JSONObject().put("end_at", workout)
                        .put("activity_type", "unshared\nline").put("duration_minutes", 1441)));
        check(parse(invalid.toString()).isEmpty(), "invalid types, ranges and free text");
        JSONObject malformed = snapshot()
                .put("today_activity", new JSONObject().put("steps", 42.5).put("date", "2026-12-15"))
                .put("workouts_today", new JSONArray().put(new JSONObject().put("end_at", workout)
                        .put("activity_type", "   ")));
        check(parse(malformed.toString()).isEmpty(), "reject non-integer steps and blank activity types");
        check(parse(snapshot().put("heart_rate", metric("bpm", 65, TIME)).toString()).size() == 1,
                "missing optional fields");
        rejects("{unshared");
        rejects(snapshot().put("schema", 3).toString());
        rejects(snapshot().put("source", "unshared").toString());
        rejects(snapshot().put("updated_at", "invalid").toString());
        rejects(new String(new char[1024 * 1024 + 1]).replace('\0', ' '));
        rejects(new String(new char[12000]).replace('\0', '['));
        rejects(snapshot().toString() + "unshared");
        String boundary = Instant.ofEpochMilli(NOW - Rules.DAY).toString();
        check(parse(snapshot().put("heart_rate", metric("bpm", 90, boundary)).toString()).isEmpty(),
                "exclude measurements aged exactly 24 hours");
        check(parse(snapshot().put("heart_rate", metric("bpm", 75, "2026-12-15 11:44:00"))
                .put("stress", metric("value", 0, "2026-12-15T03:44:00Z")).toString()).size() == 1,
                "local time follows the snapshot offset");
        JSONObject invalidSleep = new JSONObject().put("start_at", wake).put("end_at", start)
                .put("duration_minutes", 70);
        check(parse(snapshot().put("sleep_last_night", invalidSleep).toString()).isEmpty(), "reversed sleep interval");
        JSONArray many = new JSONArray();
        for (int i = 1; i <= 80; i++) {
            many.put(new JSONObject().put("end_at", Instant.ofEpochMilli(NOW - 600000 - i * 60000).toString())
                    .put("duration_minutes", 1));
        }
        rows = parse(snapshot().put("workouts_today", many).toString());
        check(rows.size() == 64 && rows.get(0).getLong("at") == NOW - 660000, "limit and sort by newest");
        System.out.println("XiaomiSnapshotTest passed");
    }
}
