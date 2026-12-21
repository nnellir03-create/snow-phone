package app.snowphone.sense;

import javax.net.ssl.HttpsURLConnection;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.CookieHandler;
import java.net.CookieManager;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.cert.Certificate;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;

/** A synthetic connection is injected for every request. No DNS, TLS sessions or accounts. */
public final class MiHttpTest {
    private static final String URL_TEXT = "https://hlth.io.mi.com/fixture";
    private static final Map<String, String> EMPTY = Collections.emptyMap();

    private static class Connection extends HttpsURLConnection {
        final ByteArrayOutputStream sent = new ByteArrayOutputStream();
        final Map<String, List<String>> fields = new LinkedHashMap<>();
        int status = 200;
        InputStream body = stream("测试");
        InputStream error;
        boolean closed;

        Connection() throws Exception { super(new URL(URL_TEXT)); }
        @Override public String getCipherSuite() { return null; }
        @Override public Certificate[] getLocalCertificates() { return null; }
        @Override public Certificate[] getServerCertificates() { return null; }
        @Override public boolean usingProxy() { return false; }
        @Override public void connect() { }
        @Override public void disconnect() { closed = true; }
        @Override public int getResponseCode() { return status; }
        @Override public Map<String, List<String>> getHeaderFields() { return fields; }
        @Override public String getHeaderField(String name) {
            for (Map.Entry<String, List<String>> entry : fields.entrySet()) {
                if (name != null && name.equalsIgnoreCase(entry.getKey())) return entry.getValue().get(0);
            }
            return null;
        }
        @Override public OutputStream getOutputStream() { return sent; }
        @Override public InputStream getInputStream() throws IOException {
            if (status >= 400) throw new IOException("wrong stream");
            return body;
        }
        @Override public InputStream getErrorStream() { return error; }
    }

    private static final class Fake extends MiHttp {
        Connection next;
        int opened;
        @Override HttpsURLConnection open(URL url) throws IOException {
            check(url.toString().equals(URL_TEXT), "unexpected destination");
            opened++;
            if (next == null) throw new IOException("fixture-private");
            return next;
        }
    }

    private static InputStream stream(String value) {
        return new ByteArrayInputStream(value.getBytes(StandardCharsets.UTF_8));
    }

    private static void check(boolean ok, String label) {
        if (!ok) throw new AssertionError(label);
    }

    private interface Call { void run() throws IOException; }
    private static void rejects(Call call) {
        try {
            call.run();
            throw new AssertionError("expected an I/O failure");
        } catch (IOException e) {
            check(!e.toString().contains("fixture-private") && e.getCause() == null && e.getSuppressed().length == 0,
                    "sensitive exception details");
        }
    }

    private static void destinations() {
        for (String host : new String[]{"account.xiaomi.com", "sts-hlth.io.mi.com", "longpolling.account.xiaomi.com",
                "hlth.io.mi.com", "lp.account.xiaomi.com"}) {
            check(MiHttp.allowed("https://" + host + "/path?q=a%2Fb"), "approved host");
            check(MiHttp.allowed("https://" + host + ":443"), "default port");
        }
        for (String raw : new String[]{null, "", "http://hlth.io.mi.com", "https:hlth.io.mi.com",
                "https://hlth.io.mi.com.evil.example", "https://hlth.io.mi.com.", "https://mi.com",
                "https://account.xiaomi.com.cn", "https://api.io.mi.com", "https://sts.api.io.mi.com",
                "https://test@hlth.io.mi.com", "https://@hlth.io.mi.com", "https://hlth.io.mi.com:",
                "https://hlth.io.mi.com:444", "https://hlth.io.mi.com#x", "https://hlth.io.mi.com#",
                "https://hlth.io.mi.com\\@other.example/", "https://hlth.io.mi.com/\r\nX:foo",
                "https://hlth%2Eio.mi.com/", URL_TEXT + new String(new char[18000]).replace('\0', 'x')}) {
            check(!MiHttp.allowed(raw), "unexpected host accepted");
        }
    }

    private static void isolation() throws Exception {
        Fake fake = new Fake();
        rejects(() -> fake.request("https://outside.example", EMPTY, null, 500));
        rejects(() -> fake.request(URL_TEXT, EMPTY, null, 0));
        rejects(() -> fake.request(URL_TEXT, Collections.singletonMap("Host", "other.example"), null, 500));
        rejects(() -> fake.request(URL_TEXT, Collections.singletonMap("X-Header", "one\r\nX: two"), null, 500));
        rejects(() -> fake.request(URL_TEXT, EMPTY, new String(new char[300000]), 500));
        check(fake.opened == 0, "invalid input reached connection");
        CookieHandler original = CookieHandler.getDefault();
        CookieHandler shared = new CookieManager();
        try {
            CookieHandler.setDefault(shared);
            rejects(() -> fake.request(URL_TEXT, EMPTY, null, 500));
            check(fake.opened == 0 && CookieHandler.getDefault() == shared, "shared cookie handler bypassed");
        } finally {
            CookieHandler.setDefault(original);
        }

        Connection get = fake.next = new Connection();
        get.status = 302;
        get.fields.put("LOCATION", Collections.singletonList("https://outside.example/"));
        get.fields.put("sEt-CoOkIe", Arrays.asList("one=test=1; Path=/; Secure; HttpOnly",
                "two=two; Expires=Wed, 21 Oct 2037 07:28:00 GMT", "invalid", "empty=; Path=/"));
        MiHttp.Response response = fake.request(URL_TEXT, Collections.singletonMap("X-Mode", "fixture"), null, 3000);
        check(get.closed && "GET".equals(get.getRequestMethod()) && !get.getDoOutput(), "GET transport");
        check(!get.getUseCaches() && !get.getInstanceFollowRedirects() && fake.opened == 1, "redirect isolation");
        check(get.getConnectTimeout() == 3000 && get.getReadTimeout() == 3000, "timeouts");
        check("fixture".equals(get.getRequestProperty("X-Mode")), "caller headers");
        check(response.status == 302 && "https://outside.example/".equals(response.location)
                && "测试".equals(response.body), "redirect retained for caller review");
        check(response.cookies.size() == 3 && "test=1".equals(response.cookies.get("one"))
                && "two".equals(response.cookies.get("two")) && "".equals(response.cookies.get("empty")),
                "response cookies");

        Connection post = fake.next = new Connection();
        post.status = 400;
        post.error = stream("模拟拒绝");
        String form = "a=示例&b=%2B";
        response = fake.request(URL_TEXT, EMPTY, form, 5000);
        check(post.closed && post.getDoOutput() && "POST".equals(post.getRequestMethod()), "POST transport");
        check(form.equals(post.sent.toString("UTF-8")), "UTF-8 form");
        check(post.getRequestProperty("Content-Type").startsWith("application/x-www-form-urlencoded"), "POST format");
        check(response.status == 400 && "模拟拒绝".equals(response.body) && response.location == null, "error response");
        check(response.cookies.isEmpty() && post.getRequestProperty("Cookie") == null, "cookie retained across calls");

        Connection empty = fake.next = new Connection();
        empty.status = 503;
        check(fake.request(URL_TEXT, EMPTY, null, 500).body.isEmpty(), "empty error response");
        Connection large = fake.next = new Connection();
        large.body = new ByteArrayInputStream(new byte[3 * 1024 * 1024]);
        rejects(() -> fake.request(URL_TEXT, EMPTY, null, 500));
        check(large.closed, "oversize stream not disconnected");
        fake.next = null;
        rejects(() -> fake.request(URL_TEXT, EMPTY, null, 500));
    }

    private static void connectionSignal() throws Exception {
        Fake fake = new Fake();
        StringBuilder order = new StringBuilder();
        fake.next = new Connection() {
            @Override public void connect() { order.append("TLS "); }
            @Override public int getResponseCode() { order.append("wait"); return 204; }
        };
        fake.request(URL_TEXT, EMPTY, null, 3000, () -> order.append("ready "));
        check(order.toString().equals("TLS ready wait"), "signal must follow connect and precede blocking read");
        fake.next = null;
        rejects(() -> fake.request(URL_TEXT, EMPTY, null, 3000, () -> { throw new AssertionError("early signal"); }));
        fake.next = new Connection() {
            @Override public void connect() { fake.cancel(); }
        };
        rejects(() -> fake.request(URL_TEXT, EMPTY, null, 3000, () -> { throw new AssertionError("stale signal"); }));
    }

    private static void cancellation() throws Exception {
        Fake fake = new Fake();
        CountDownLatch reading = new CountDownLatch(1), unblock = new CountDownLatch(1);
        fake.next = new Connection() {
            @Override public InputStream getInputStream() throws IOException {
                reading.countDown();
                try {
                    if (!unblock.await(3, TimeUnit.SECONDS)) throw new AssertionError("no disconnect");
                } catch (InterruptedException ex) {
                    throw new AssertionError(ex);
                }
                return stream("ignored");
            }
            @Override public void disconnect() { super.disconnect(); unblock.countDown(); }
        };
        FutureTask<Void> task = new FutureTask<>(() -> {
            rejects(() -> fake.request(URL_TEXT, EMPTY, null, 5000));
            return null;
        });
        new Thread(task).start();
        check(reading.await(3, TimeUnit.SECONDS), "request did not start");
        fake.cancel();
        task.get(3, TimeUnit.SECONDS);
        fake.cancel();
        rejects(() -> fake.request(URL_TEXT, EMPTY, null, 1000));
        check(fake.opened == 1 && fake.next.closed, "cancelled transport reopened");
    }

    public static void main(String[] args) throws Exception {
        destinations();
        isolation();
        connectionSignal();
        cancellation();
        System.out.println("MiHttpTest passed");
    }
}
