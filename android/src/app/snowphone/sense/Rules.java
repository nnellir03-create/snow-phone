package app.snowphone.sense;

import java.net.URI;
import java.util.Locale;

final class Rules {
    static final long DAY = 86_400_000L;
    static final long SYNC = 900_000L;
    static boolean fresh(long at, long now) {
        return at > now - DAY && at <= now;
    }
    static String origin(String raw) {
        URI uri = URI.create(raw.trim());
        String host = uri.getHost();
        if (!"https".equalsIgnoreCase(uri.getScheme()) || host == null || uri.getUserInfo() != null
                || uri.getQuery() != null || uri.getFragment() != null || uri.getPort() > 65535
                || uri.getPort() == 0 || !(uri.getRawPath().isEmpty() || uri.getRawPath().equals("/")))
            throw new IllegalArgumentException();
        return "https://" + host.toLowerCase(Locale.ROOT) + (uri.getPort() == 443 || uri.getPort() == -1 ? "" : ":" + uri.getPort());
    }
    static String code(String raw) {
        String value = raw.replaceAll("[\\s-]", "").toUpperCase(Locale.ROOT);
        if (!value.matches("[0-9A-F]{16}")) throw new IllegalArgumentException();
        return value;
    }
    static int pulse(byte[] frame) {
        if (frame == null || frame.length < 2) return 0;
        if ((frame[0] & 6) == 4) return 0;  // sensor contact supported but not detected
        int value = frame[1] & 255;
        if ((frame[0] & 1) != 0) {
            if (frame.length < 3) return 0;
            value += (frame[2] & 255) << 8;
        }
        return value < 25 || value > 240 ? 0 : value;
    }
    // At least two stationary observations, with a dwell. GPS jitter is not an arrival.
    static boolean qualifies(float accuracy, long ageMillis) {
        return Float.isFinite(accuracy) && accuracy > 0f && accuracy <= 100f && ageMillis >= 0 && ageMillis <= 120_000L;
    }
    static boolean arrived(float fromPrevious, float fromCandidate, long dwellMillis, boolean moving) {
        return !moving && fromPrevious >= 180 && fromCandidate <= 95 && dwellMillis >= 90_000 && dwellMillis <= 900_000;
    }
    static boolean canSetHome(float accuracy,long age,boolean moving) {
        return !moving && qualifies(accuracy,age) && accuracy<=40 && age<=90_000L;
    }
    static Boolean home(float distance,float referenceAccuracy,float accuracy,boolean moving,long measured,long saved) {
        if(saved<=0||measured<=saved||!Float.isFinite(distance)||distance<0||
                !canSetHome(referenceAccuracy,0,false)||!qualifies(accuracy,0))return null;
        float uncertainty=referenceAccuracy+accuracy;
        if(!moving&&distance+uncertainty<=140)return Boolean.TRUE;
        if(distance-uncertainty>=200)return Boolean.FALSE;
        return null;
    }
    static boolean reusePlace(float distance,float oldAccuracy,float accuracy,long elapsed,boolean moving) {
        return !moving && distance <= 35 && oldAccuracy <= 50 && accuracy <= 50 && elapsed >= 0 && elapsed < SYNC;
    }
    static boolean liveFix(long measured, long requested) {
        return measured>=requested;
    }
    static boolean retryPoll(int status,int failures) {
        // Allow the previous 20-second long poll to finish during a quick restart.
        return status==409 && failures<=3;
    }
    static long backoff(int failures) {
        return Math.min(300_000L, 2000L << Math.min(8,Math.max(0,failures)));
    }
}
