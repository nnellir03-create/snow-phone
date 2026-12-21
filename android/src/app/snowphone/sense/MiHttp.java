package app.snowphone.sense;

import javax.net.ssl.HttpsURLConnection;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.CookieHandler;
import java.net.SocketTimeoutException;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;

/** One HTTPS hop. The caller decides which response cookies and destinations to use. */
class MiHttp {
    private static final int MAX_URL = 16 * 1024;
    private static final int MAX_HEADERS = 32 * 1024;
    private static final int MAX_FORM = 256 * 1024;
    private static final int MAX_BODY = 2 * 1024 * 1024;
    private static final String TOKEN = "[!#$%&'*+.^_\u0060|~a-zA-Z0-9-]+";
    private final Set<HttpsURLConnection> active = Collections.newSetFromMap(new IdentityHashMap<>());
    private volatile boolean cancelled;

    static final class Response {
        final int status;
        final String body;
        final String location;
        final Map<String, String> cookies;

        Response(int status, String body, String location, Map<String, String> cookies) {
            this.status = status;
            this.body = body;
            this.location = location;
            this.cookies = Collections.unmodifiableMap(new LinkedHashMap<>(cookies));
        }
    }

    private static final String REGION = "(?:[a-z0-9-]{1,32}\\.)?";
    private static final String ACCOUNT_HOST = REGION + "account\\.xiaomi\\.com";
    private static final String POLL_HOST = REGION + "lp\\.account\\.xiaomi\\.com";
    private static final String LOGIN_PATH = "/longPolling/login";

    private static boolean loginPage(String host, String path) {
        return LOGIN_PATH.equals(path) && host.matches(ACCOUNT_HOST)
                && !host.equals("lp.account.xiaomi.com") && !host.equals("longpolling.account.xiaomi.com");
    }

    private static boolean confirmation(String host, String path) {
        // New tickets use a dedicated poll host. Older tickets used the login path.
        if ("/lp/s".equals(path)) return host.matches(POLL_HOST);
        return LOGIN_PATH.equals(path) && (host.matches(ACCOUNT_HOST) || host.matches(POLL_HOST));
    }

    static boolean loginAddress(String url, boolean browser) {
        if (!allowed(url)) return false;
        URI uri = URI.create(url);
        String host = uri.getHost().toLowerCase(Locale.ROOT);
        return browser ? loginPage(host, uri.getRawPath()) : confirmation(host, uri.getRawPath());
    }

    static boolean allowed(String url) {
        if (url == null || url.length() > MAX_URL) return false;
        try {
            URI uri = new URI(url);
            String host = uri.getHost();
            if (!"https".equalsIgnoreCase(uri.getScheme()) || host == null
                    || uri.getRawUserInfo() != null || uri.getRawFragment() != null) return false;
            String authority = uri.getRawAuthority();
            if (!host.equalsIgnoreCase(authority) && !(host + ":443").equalsIgnoreCase(authority)) return false;
            switch (host.toLowerCase(Locale.ROOT)) {
                case "account.xiaomi.com":
                case "lp.account.xiaomi.com":
                case "longpolling.account.xiaomi.com":
                case "sts-hlth.io.mi.com":
                case "hlth.io.mi.com":
                    return true;
                default:
                    String name = host.toLowerCase(Locale.ROOT);
                    return loginPage(name, uri.getRawPath()) || confirmation(name, uri.getRawPath());
            }
        } catch (URISyntaxException invalid) {
            return false;
        }
    }

    HttpsURLConnection open(URL url) throws IOException {
        return (HttpsURLConnection) url.openConnection();
    }

    void cancel() {
        HttpsURLConnection[] running;
        synchronized (active) {
            cancelled = true;
            running = active.toArray(new HttpsURLConnection[0]);
            active.clear();
        }
        for (HttpsURLConnection http : running) disconnect(http);
    }

    private static void disconnect(HttpsURLConnection http) {
        try { http.disconnect(); } catch (RuntimeException ignored) { }
    }

    private void check(long deadline) throws IOException {
        if (cancelled || CookieHandler.getDefault() != null) throw new IOException();
        if (System.nanoTime() - deadline >= 0) throw new SocketTimeoutException();
    }

    private static Map<String, String> checkedHeaders(Map<String, String> headers) throws IOException {
        Map<String, String> checked = new TreeMap<>(String.CASE_INSENSITIVE_ORDER);
        int budget = MAX_HEADERS;
        for (Map.Entry<String, String> field : headers.entrySet()) {
            String name = field.getKey(), value = field.getValue();
            if (name == null || value == null || name.length() > 256 || value.length() > budget
                    || !name.matches(TOKEN) || !value.matches("[ -~]*")
                    || "Host".equalsIgnoreCase(name) || "Content-Length".equalsIgnoreCase(name)
                    || "Transfer-Encoding".equalsIgnoreCase(name) || "Proxy-Authorization".equalsIgnoreCase(name)
                    || checked.put(name, value) != null) throw new IOException();
            budget -= name.length() + value.length() + 4;
            if (budget < 0 || checked.size() > 64) throw new IOException();
        }
        return checked;
    }

    private static Map<String, String> cookies(HttpsURLConnection http) throws IOException {
        Map<String, String> values = new LinkedHashMap<>();
        int budget = MAX_HEADERS;
        for (Map.Entry<String, List<String>> field : http.getHeaderFields().entrySet()) {
            if (!"Set-Cookie".equalsIgnoreCase(field.getKey())) continue;
            for (String line : field.getValue()) {
                if (line == null || line.length() > budget) throw new IOException();
                budget -= line.length();
                int eq = line.indexOf('='), end = line.indexOf(';');
                if (eq <= 0 || end >= 0 && end < eq) continue;
                String name = line.substring(0, eq).trim();
                String value = line.substring(eq + 1, end < 0 ? line.length() : end).trim();
                if (name.matches(TOKEN) && value.matches("[ -~]*")) values.put(name, value);
            }
        }
        return values;
    }

    private String read(InputStream input, long deadline) throws IOException {
        if (input == null) return "";
        try (InputStream stream = input) {
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            for (int n; (n = stream.read(buffer)) != -1;) {
                check(deadline);
                if (bytes.size() + n > MAX_BODY) throw new IOException();
                bytes.write(buffer, 0, n);
            }
            return bytes.toString("UTF-8");
        }
    }

    Response request(String url, Map<String, String> headers, String form, int timeoutMs) throws IOException {
        return request(url, headers, form, timeoutMs, null);
    }

    Response request(String url, Map<String, String> headers, String form, int timeoutMs,
                     Runnable connected) throws IOException {
        HttpsURLConnection http = null;
        try {
            if (!allowed(url) || timeoutMs <= 0 || timeoutMs > 180000 || form != null && form.length() > MAX_FORM)
                throw new IOException();
            long deadline = System.nanoTime() + timeoutMs * 1_000_000L;
            Map<String, String> fields = checkedHeaders(headers);
            byte[] payload = form == null ? null : form.getBytes(StandardCharsets.UTF_8);
            if (payload != null && payload.length > MAX_FORM) throw new IOException();
            check(deadline);
            http = open(new URL(url));
            synchronized (active) {
                active.add(http);
            }
            check(deadline);
            http.setInstanceFollowRedirects(false);
            http.setUseCaches(false);
            http.setAllowUserInteraction(false);
            http.setConnectTimeout(timeoutMs);
            http.setReadTimeout(timeoutMs);
            http.setRequestMethod(payload == null ? "GET" : "POST");
            for (Map.Entry<String, String> field : fields.entrySet())
                http.setRequestProperty(field.getKey(), field.getValue());
            if (payload != null) {
                http.setRequestProperty("Content-Type", "application/x-www-form-urlencoded; charset=UTF-8");
                http.setDoOutput(true);
                http.setFixedLengthStreamingMode(payload.length);
                check(deadline);
                try (OutputStream out = http.getOutputStream()) { out.write(payload); }
            }
            check(deadline);
            if (connected != null) {
                http.connect();
                check(deadline);
                connected.run();
            }
            int status = http.getResponseCode();
            if (status < 100 || status > 599 || http.getContentLengthLong() > MAX_BODY) throw new IOException();
            String location = http.getHeaderField("Location");
            if (location != null && (location.length() > MAX_URL || !location.matches("[ -~]*"))) throw new IOException();
            Map<String, String> received = cookies(http);
            check(deadline);
            String body = read(status >= 400 ? http.getErrorStream() : http.getInputStream(), deadline);
            check(deadline);
            return new Response(status, body, location, received);
        } catch (SocketTimeoutException timeout) {
            throw new SocketTimeoutException("Request timed out");
        } catch (IOException | RuntimeException failure) {
            // Network exception messages may contain the URL, headers or body.
            throw new IOException("Request failed");
        } finally {
            if (http != null) {
                boolean owned;
                synchronized (active) { owned = active.remove(http); }
                if (owned) disconnect(http);
            }
        }
    }
}
