package com.mll.outbox;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.SQLException;
import java.time.Duration;
import java.util.List;
import java.util.Map;

/** 示例程序：两个 SQLite 文件，中间用本机的 HTTP 连起来。时间是拨动的，不用真的等。已经写好。 */
public final class Demo {
    private static final int MAX_BODY = 64 * 1024;
    private static final String KEY_ID = "X-Webhook-Key-Id";
    private static final String TIMESTAMP = "X-Webhook-Timestamp";
    private static final String SIGNATURE = "X-Webhook-Signature";
    private static final Map<String, byte[]> KEYS =
            Map.of("k1", "demo-key-one".getBytes(), "k2", "demo-key-two".getBytes());

    private long now = 1_800_000_000L;
    private String signingKey = "k1";
    private Receiver receiver;
    /** 下一次请求先办完，再假装回答丢了 */
    private boolean loseNextAnswer;
    /** 不是 0 时，接收方直接回这个状态码 */
    private int outage;

    private interface Act {
        void play() throws Exception;
    }

    public static void main(String[] args) throws Exception {
        Path directory = Files.createTempDirectory("mll-outbox-");
        try {
            new Demo().run(directory);
        } finally {
            Files.deleteIfExists(directory.resolve("enterprise.sqlite"));
            Files.deleteIfExists(directory.resolve("workbench.sqlite"));
            Files.deleteIfExists(directory);
        }
    }

    private void run(Path directory) throws Exception {
        Path workbench = directory.resolve("workbench.sqlite");
        receiver = new Receiver(workbench, new Webhook(only("k1")));
        var enterprise = new Enterprise(directory.resolve("enterprise.sqlite"), new RetryPolicy(() -> 0.5));
        var signer = new Webhook(KEYS);
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/webhooks/events", this::answer);
        server.start();
        URI url = URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/webhooks/events");
        try (HttpClient client = HttpClient.newBuilder().proxy(HttpClient.Builder.NO_PROXY).build()) {
            Enterprise.Sender sender = (body, at) -> post(client, url, signer, body, at);
            act("第 1 幕　企业批准，审批和事件一起保存", () -> {
                approve(enterprise, 1);
                show(enterprise, 1);
            });
            act("第 2 幕　工作台办完了，回答丢在路上", () -> {
                loseNextAnswer = true;
                deliver(enterprise, sender, 1);
                now += 8;
                deliver(enterprise, sender, 1);
                System.out.println("  工作台写了 " + receiver.appliedCount("WO-1001") + " 次");
            });
            act("第 3 幕　工作台停机，三次都没成功", () -> {
                approve(enterprise, 2);
                outage = 503;
                deliver(enterprise, sender, 2);
                now += 8;
                deliver(enterprise, sender, 2);
                now += 15;
                deliver(enterprise, sender, 2);
                outage = 0;
            });
            act("第 4 幕　换签名密钥：k1 换成 k2", () -> {
                receiver = new Receiver(workbench, new Webhook(KEYS));
                System.out.println("  工作台两把都认");
                approve(enterprise, 3);
                deliver(enterprise, sender, 3);
                signingKey = "k2";
                System.out.println("  企业改用 k2 签名");
                approve(enterprise, 4);
                deliver(enterprise, sender, 4);
                receiver = new Receiver(workbench, new Webhook(only("k2")));
                signingKey = "k1";
                System.out.println("  工作台撤下 k1，还有人拿 k1 来签");
                approve(enterprise, 5);
                deliver(enterprise, sender, 5);
            });
            act("第 5 幕　检查用户填写的投递地址", Demo::checkTargets);
        } finally {
            server.stop(0);
        }
    }

    private static void checkTargets() {
        Map<String, String> dns = Map.of("hooks.example.com", "93.184.215.14", "inner.example.com", "10.0.0.8");
        var policy = new TargetPolicy(host -> List.of(InetAddress.getByName(dns.getOrDefault(host, host))));
        for (String target : List.of("https://hooks.example.com/events", "http://hooks.example.com/events",
                "https://169.254.169.254/latest/meta-data", "https://inner.example.com/admin", "https://[::1]/")) {
            try {
                policy.check(URI.create(target));
                System.out.println("  可以　" + target);
            } catch (IOException refused) {
                System.out.println("  拒绝　" + target + "　" + refused.getMessage());
            }
        }
    }

    private static Map<String, byte[]> only(String keyId) {
        return Map.of(keyId, KEYS.get(keyId));
    }

    private static Event event(int number) {
        return new Event("evt-100" + number, "WO-100" + number, "INC-12" + (2 + number), "APPROVED");
    }

    private void approve(Enterprise enterprise, int number) throws SQLException {
        enterprise.approve(event(number), now);
    }

    private void deliver(Enterprise enterprise, Enterprise.Sender sender, int number) throws Exception {
        enterprise.deliverNext(now, sender);
        show(enterprise, number);
    }

    private void show(Enterprise enterprise, int number) throws SQLException {
        Event event = event(number);
        var row = enterprise.delivery(event.eventId());
        if (row == null) {
            System.out.println("  " + event.eventId() + "：outbox 里没有");
            return;
        }
        System.out.println("  " + event.eventId() + "：" + row.status() + "，投递过 " + row.attempts() + " 次"
                + (row.lastError() == null ? "" : "，" + row.lastError())
                + (row.nextAt() == null || row.nextAt() <= now ? "" : "，" + (row.nextAt() - now) + " 秒后再试"));
    }

    private static void act(String title, Act act) throws Exception {
        System.out.println(title);
        try {
            act.play();
        } catch (UnsupportedOperationException missing) {
            System.out.println("  （" + missing.getMessage() + "）");
        }
    }

    // #region 发送
    private Enterprise.Reply post(HttpClient client, URI url, Webhook signer, byte[] body, long at)
            throws IOException, InterruptedException {
        String timestamp = Long.toString(at);
        var request = HttpRequest.newBuilder(url)
                .timeout(Duration.ofSeconds(3))
                .header("Content-Type", "application/json")
                .header(KEY_ID, signingKey)
                .header(TIMESTAMP, timestamp)
                .header(SIGNATURE, signer.sign(signingKey, timestamp, body))
                .POST(HttpRequest.BodyPublishers.ofByteArray(body))
                .build();
        var response = client.send(request, HttpResponse.BodyHandlers.discarding());
        Long retryAfter = response.headers().firstValue("Retry-After")
                .filter(value -> value.matches("[0-9]{1,9}")).map(Long::valueOf).orElse(null);
        return new Enterprise.Reply(response.statusCode(), retryAfter);
    }
    // #endregion 发送

    // #region 接收
    private void answer(HttpExchange exchange) throws IOException {
        try (exchange) {
            byte[] body = exchange.getRequestBody().readNBytes(MAX_BODY + 1);
            var headers = exchange.getRequestHeaders();
            int status;
            if (outage != 0) {
                status = outage;
            } else if (body.length > MAX_BODY) {
                status = 413;
            } else {
                try {
                    status = receiver.receive(headers.getFirst(KEY_ID), headers.getFirst(TIMESTAMP),
                            headers.getFirst(SIGNATURE), body, now);
                } catch (SQLException error) {
                    status = 500;
                } catch (UnsupportedOperationException missing) {
                    status = 501;
                }
            }
            if (loseNextAnswer) {
                loseNextAnswer = false;
                return;
            }
            exchange.sendResponseHeaders(status, -1);
        }
    }
    // #endregion 接收
}
