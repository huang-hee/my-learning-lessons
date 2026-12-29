package com.mll.outbox;

import java.io.IOException;
import java.net.InetAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.DoubleSupplier;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import mll.lessonkit.Grade;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestMethodOrder;
import org.junit.jupiter.api.io.TempDir;

@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class GradeTest {
    private static final Duration LIMIT = Duration.ofSeconds(8);
    private static final long NOW = 1_800_000_000L;
    private static final byte[] OLD_KEY = "grade-old-key-0001".getBytes(StandardCharsets.UTF_8); // secrets-scan: allow
    private static final byte[] NEW_KEY = "grade-new-key-0002".getBytes(StandardCharsets.UTF_8); // secrets-scan: allow
    /** 0xFF 在 UTF-8 里不合法，转成字符串再转回来会变成别的字节。 */
    private static final byte[] NOT_UTF8 = {'{', (byte) 0xFF, '}'};

    @TempDir
    Path directory;

    private Path enterpriseFile;
    private Path receiverFile;
    private Event event;

    @BeforeEach
    void prepare() {
        enterpriseFile = directory.resolve("enterprise.sqlite");
        receiverFile = directory.resolve("workbench.sqlite");
        event = new Event("evt-grade-7", "WO-9020", "INC-907", "APPROVED");
    }

    // ---------- 第 1 步 ----------

    @Test
    @Order(1)
    @DisplayName("审批结果和待投递事件一起保存，重新打开数据库还在")
    void savesBoth() throws Exception {
        enterprise(() -> 0).approve(event, NOW);
        // 换一个对象重新打开，和进程重启一样
        Enterprise reopened = enterprise(() -> 0);
        Grade.equal("找不到审批决定", "APPROVED", reopened.decision("INC-907"));
        Enterprise.Delivery row = reopened.delivery("evt-grade-7");
        Grade.check(row != null, "outbox 里没有这个事件", "有一行 pending", "没有");
        Grade.equal("刚保存的事件状态不对", "pending", row.status());
        Grade.equal("刚保存的事件还没有投递过", 0, row.attempts());
        Grade.equal("刚保存的事件应当马上就能投递", NOW, row.nextAt());
    }

    @Test
    @Order(2)
    @DisplayName("审批和事件有一个写不进去，另一个也不留下")
    void rollsBackBoth() throws Exception {
        var enterprise = enterprise(() -> 0);
        enterprise.approve(event, NOW);
        var sameEvent = new Event("evt-grade-7", "WO-2", "INC-2", "APPROVED");
        Grade.throwsException(SQLException.class, "事件号重复，outbox 写不进去，approve 应当报告失败",
                () -> enterprise.approve(sameEvent, NOW));
        Grade.equal("事件没有存下来，审批却留下了：以后不会有人去通知", null, enterprise.decision("INC-2"));

        var sameApproval = new Event("evt-grade-8", "WO-9020", "INC-907", "APPROVED");
        Grade.throwsException(SQLException.class, "企业工单号重复，审批写不进去，approve 应当报告失败",
                () -> enterprise.approve(sameApproval, NOW));
        Grade.equal("审批没有存下来，事件却留下了：会通知一次没有发生的审批",
                null, enterprise.delivery("evt-grade-8"));
        Grade.equal("撤销时动了之前已经保存的审批", "APPROVED", enterprise.decision("INC-907"));
        enterprise.approve(new Event("evt-grade-9", "WO-9", "INC-9", "APPROVED"), NOW);
        Grade.equal("失败过一次以后，后面的审批存不进去了", "APPROVED", enterprise.decision("INC-9"));
    }

    @Test
    @Order(3)
    @DisplayName("事件到了时间才发送，得到 2xx 就记为已发送")
    void sendsWhenDue() throws Exception {
        var enterprise = enterprise(() -> 0);
        var sent = new ArrayList<byte[]>();
        Enterprise.Sender sender = (body, now) -> {
            sent.add(body);
            return new Enterprise.Reply(204, null);
        };
        Grade.equal("outbox 是空的，deliverNext 应当返回 false", false, deliver(enterprise, NOW, sender));
        enterprise.approve(event, NOW + 60);
        Grade.equal("还没到时间，deliverNext 应当返回 false", false, deliver(enterprise, NOW + 59, sender));
        Grade.equal("还没到时间就发出去了", 0, sent.size());
        Grade.equal("到了时间，deliverNext 应当返回 true", true, deliver(enterprise, NOW + 60, sender));
        Grade.equal("到了时间应当发送一次", 1, sent.size());
        Grade.equal("发出去的正文不对", event, Event.fromBody(sent.getFirst()));
        Grade.equal("得到 204 以后的状态不对", "sent", enterprise.delivery("evt-grade-7").status());
        Grade.equal("已经发送成功，不该再安排下一次", null, enterprise.delivery("evt-grade-7").nextAt());
        Grade.equal("已经发送成功，不该再发", false, deliver(enterprise, NOW + 9999, sender));
        Grade.equal("已经发送成功，却又发了一次", 1, sent.size());
    }

    @Test
    @Order(4)
    @DisplayName("两个投递器不会同时发一个事件，一个中途退出后另一个能接着发")
    void leasesOneByOne() throws Exception {
        var first = enterprise(() -> 0);
        var second = enterprise(() -> 0);
        first.approve(event, NOW);
        var sends = new AtomicInteger();
        var arrived = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        // 第一个投递器停在「请求已经发出、还没有回答」这里
        var stuck = new FutureTask<>(() -> first.deliverNext(NOW, (body, now) -> {
            sends.incrementAndGet();
            arrived.countDown();
            if (!release.await(20, TimeUnit.SECONDS)) throw new IOException("判题没有放行");
            return new Enterprise.Reply(503, null);
        }));
        background(stuck);
        Enterprise.Sender ok = (body, now) -> {
            sends.incrementAndGet();
            return new Enterprise.Reply(200, null);
        };
        try {
            awaitHeld(arrived, stuck, "第一个投递器发出请求");
            Grade.equal("第一个投递器正在发，第二个又领到了同一条", false, deliver(second, NOW + 1, ok));
            Grade.equal("同一个事件被两个投递器同时发送", 1, sends.get());
            Grade.equal("第一个投递器一直没有结果，30 秒的租约到期后，别的投递器应当能接着发",
                    true, deliver(second, NOW + 31, ok));
            Grade.equal("接着发成功以后的状态不对", "sent", second.delivery("evt-grade-7").status());
        } finally {
            release.countDown();
        }
        result(stuck, "deliverNext");
        Grade.equal("第一个投递器迟到的失败结果，盖掉了后来的成功",
                "sent", second.delivery("evt-grade-7").status());

        // 四个投递器抢 24 个事件
        for (int i = 0; i < 24; i++) {
            first.approve(new Event("evt-" + i, "WO-" + i, "INC-" + i, "APPROVED"), NOW);
        }
        Map<String, AtomicInteger> times = new ConcurrentHashMap<>();
        var barrier = new CyclicBarrier(4);
        var workers = new ArrayList<FutureTask<Boolean>>();
        for (int i = 0; i < 4; i++) {
            var each = enterprise(() -> 0);
            var worker = new FutureTask<>(() -> {
                barrier.await(10, TimeUnit.SECONDS);
                for (int turn = 0; turn < 30; turn++) {
                    each.deliverNext(NOW, (body, now) -> {
                        times.computeIfAbsent(new String(body, StandardCharsets.UTF_8), any -> new AtomicInteger())
                                .incrementAndGet();
                        return new Enterprise.Reply(200, null);
                    });
                }
                return true;
            });
            workers.add(worker);
            background(worker);
        }
        for (var worker : workers) result(worker, "deliverNext");
        Grade.equal("四个投递器一起发 24 个事件，有的没有发", 24, times.size());
        Grade.equal("四个投递器一起发 24 个事件，有的发了不止一次",
                List.of(), times.values().stream().map(AtomicInteger::get).filter(count -> count != 1).toList());
    }

    // ---------- 第 2 步 ----------

    @Test
    @Order(5)
    @DisplayName("用指定的密钥给时间戳和原始正文签名")
    void signsRawBody() throws Exception {
        var webhook = new Webhook(Map.of("old", OLD_KEY, "new", NEW_KEY));
        for (String text : List.of("{\"a\":1}", "{ \"a\" : 1 }\n", "工单", "")) {
            byte[] body = text.getBytes(StandardCharsets.UTF_8);
            Grade.equal("用 old 这把密钥签出来的结果不对：签的应当是「时间戳.正文」",
                    expected(OLD_KEY, "1800000000", body), webhook.sign("old", "1800000000", body));
            Grade.equal("换成 new 这把密钥，签出来的结果不对",
                    expected(NEW_KEY, "1800000001", body), webhook.sign("new", "1800000001", body));
        }
        Grade.equal("正文不是合法的 UTF-8 时签名不对：正文转成字符串再转回来，字节会变",
                expected(OLD_KEY, "1800000000", NOT_UTF8), webhook.sign("old", "1800000000", NOT_UTF8));
    }

    @Test
    @Order(6)
    @DisplayName("按收到的原始字节验签，拒绝篡改、错误密钥和过期的请求")
    void verifiesRawBody() throws Exception {
        var webhook = new Webhook(Map.of("old", OLD_KEY));
        byte[] pretty = "{\n  \"eventId\" : \"evt-1\",\n  \"note\" : \"带空格和换行\"\n}\n".getBytes(StandardCharsets.UTF_8);
        String stamp = Long.toString(NOW);
        String signature = expected(OLD_KEY, stamp, pretty);
        for (long now : List.of(NOW, NOW + 300, NOW - 300)) {
            Grade.equal("合法的请求没有通过，时间相差 " + (now - NOW) + " 秒", true,
                    webhook.verify("old", stamp, signature, pretty, now));
        }
        for (long now : List.of(NOW + 301, NOW - 301)) {
            Grade.equal("时间相差 " + (now - NOW) + " 秒，超过了 300 秒，应当拒绝", false,
                    webhook.verify("old", stamp, signature, pretty, now));
        }
        Grade.equal("正文不是合法的 UTF-8，签名是对的，却没有通过：正文转成字符串再转回来，字节会变", true,
                webhook.verify("old", stamp, expected(OLD_KEY, stamp, NOT_UTF8), NOT_UTF8, NOW));
        byte[] compact = "{\"eventId\":\"evt-1\",\"note\":\"带空格和换行\"}".getBytes(StandardCharsets.UTF_8);
        Grade.equal("正文的空格和换行变了，签名却通过了：要验收到的原始字节", false,
                webhook.verify("old", stamp, signature, compact, NOW));
        Grade.equal("时间戳被改过，签名却通过了", false,
                webhook.verify("old", Long.toString(NOW + 1), signature, pretty, NOW));
        Grade.equal("用别的密钥签的，却通过了", false,
                webhook.verify("old", stamp, expected(NEW_KEY, stamp, pretty), pretty, NOW));
        var bad = new ArrayList<String[]>();
        bad.add(new String[] {"old", null, signature});
        bad.add(new String[] {"old", stamp, null});
        bad.add(new String[] {"old", "不是数字", signature});
        bad.add(new String[] {"old", "99999999999999999999", signature});
        bad.add(new String[] {"old", stamp, ""});
        bad.add(new String[] {"old", stamp, "sha256="});
        bad.add(new String[] {"old", stamp, "sha256=zz"});
        bad.add(new String[] {"old", stamp, signature.substring(0, 20)});
        for (String[] headers : bad) {
            String shown = String.join("，", Arrays.stream(headers).map(String::valueOf).toList());
            Grade.equal("请求头是（" + shown + "），应当返回 false", false,
                    Grade.doesNotThrow("请求头是（" + shown + "）时不该抛异常",
                            () -> webhook.verify(headers[0], headers[1], headers[2], pretty, NOW)));
        }
    }

    @Test
    @Order(7)
    @DisplayName("换密钥期间新旧两把都能用，撤下后旧的被拒绝")
    void rotatesKeys() throws Exception {
        byte[] body = event.toBody();
        String stamp = Long.toString(NOW);
        String byOld = expected(OLD_KEY, stamp, body);
        String byNew = expected(NEW_KEY, stamp, body);
        var both = new Webhook(Map.of("old", OLD_KEY, "new", NEW_KEY));
        Grade.equal("两把都在时，旧密钥签的没有通过", true, both.verify("old", stamp, byOld, body, NOW));
        Grade.equal("两把都在时，新密钥签的没有通过", true, both.verify("new", stamp, byNew, body, NOW));
        Grade.doesNotThrow("没有带密钥编号时不该抛异常", () -> both.verify(null, stamp, byOld, body, NOW));
        var onlyNew = new Webhook(Map.of("new", NEW_KEY));
        Grade.equal("旧密钥撤下以后还能通过", false, onlyNew.verify("old", stamp, byOld, body, NOW));
        Grade.equal("旧密钥撤下以后，新密钥签的没有通过", true, onlyNew.verify("new", stamp, byNew, body, NOW));
    }

    // ---------- 第 3 步 ----------

    @Test
    @Order(8)
    @DisplayName("本地写入失败时不留去重记录，再投一次能成功")
    void retriesAfterFailedWrite() throws Exception {
        var receiver = receiver();
        execute(receiverFile, "CREATE TRIGGER broken BEFORE INSERT ON local_results "
                + "BEGIN SELECT RAISE(ABORT, '判题让这次写入失败'); END");
        byte[] body = event.toBody();
        Grade.throwsException(SQLException.class, "本地结果写不进去，receive 应当把错误抛出来",
                () -> receive(receiver, body, NOW));
        execute(receiverFile, "DROP TRIGGER broken");
        Grade.equal("上一次没有写成，再投一次应当重新写入：去重记录要和业务结果在同一个事务里",
                202, receive(receiver, body, NOW + 5));
        Grade.equal("再投一次以后，本地结果的条数不对", 1, receiver.appliedCount("WO-9020"));
    }

    @Test
    @Order(9)
    @DisplayName("原样重投只写一次，同一个事件号换了正文报告冲突")
    void appliesOnce() throws Exception {
        byte[] body = ("{\n  \"eventId\" : \"evt-grade-7\",\n  \"ticketId\" : \"WO-9020\",\n"
                + "  \"externalId\" : \"INC-907\",\n  \"decision\" : \"APPROVED\"\n}\n").getBytes(StandardCharsets.UTF_8);
        var receiver = receiver();
        Grade.equal("正文带着换行和空格，签名是对的，应当接受：不要拿重新生成的 JSON 去验签",
                202, receive(receiver, body, NOW));
        // 换一个对象，和进程重启一样
        var restarted = receiver();
        Grade.equal("原样重投应当回 200", 200, receive(restarted, body, NOW + 5));
        Grade.equal("原样重投以后，本地结果的条数不对", 1, restarted.appliedCount("WO-9020"));
        byte[] changed = new Event("evt-grade-7", "WO-CHANGED", "INC-907", "APPROVED").toBody();
        Grade.equal("事件号用过，正文不一样，应当回 409", 409, receive(restarted, changed, NOW + 6));
        Grade.equal("报告冲突的事件不该写进本地", 0, restarted.appliedCount("WO-CHANGED"));

        byte[] forged = new Event("evt-forged", "WO-FORGED", "INC-1", "APPROVED").toBody();
        Grade.equal("签名不对应当回 401", 401,
                receiver.receive("old", "" + NOW, expected(NEW_KEY, "" + NOW, forged), forged, NOW));
        Grade.equal("签名不对的事件写进了本地", 0, receiver.appliedCount("WO-FORGED"));
        Grade.equal("签名是对的，正文不是合法的事件，应当回 400", 400,
                receive(receiver, "不是 JSON".getBytes(StandardCharsets.UTF_8), NOW));
    }

    // ---------- 第 4 步 ----------

    @Test
    @Order(10)
    @DisplayName("临时失败先等 5～10 秒，再等 10～20 秒，重试沿用原来的事件")
    void backsOff() throws Exception {
        for (double random : List.of(0.0, 0.5, 0.99)) {
            var policy = new RetryPolicy(() -> random);
            for (Enterprise.Reply reply : temporary()) {
                String what = (reply == null ? "没有得到回答" : "HTTP " + reply.status()) + "，随机数是 " + random;
                RetryPolicy.Next first = policy.after(1, reply, NOW);
                RetryPolicy.Next second = policy.after(2, reply, NOW);
                Grade.equal(what + "，第 1 次失败后的状态不对", "pending", first.status());
                Grade.equal(what + "，第 2 次失败后的状态不对", "pending", second.status());
                inRange(what + "，第 1 次失败后等的秒数不对", 5, 10, first.nextAt() - NOW);
                inRange(what + "，第 2 次失败后等的秒数不对", 10, 20, second.nextAt() - NOW);
            }
        }
        Grade.check(!new RetryPolicy(() -> 0.0).after(2, null, NOW).nextAt()
                        .equals(new RetryPolicy(() -> 0.99).after(2, null, NOW).nextAt()),
                "等待的秒数没有随机的部分，一起失败的事件会一起重发", "随机数不同，秒数也不同", "一样");

        var enterprise = enterprise(() -> 0.5);
        enterprise.approve(event, NOW);
        var bodies = new ArrayList<String>();
        Enterprise.Sender failing = (body, now) -> {
            bodies.add(new String(body, StandardCharsets.UTF_8));
            throw new IOException("判题断开了连接");
        };
        deliver(enterprise, NOW, failing);
        var row = enterprise.delivery("evt-grade-7");
        Grade.equal("没有得到回答以后的状态不对", "pending", row.status());
        Grade.equal("投递次数不对", 1, row.attempts());
        Grade.check(row.lastError() != null, "没有记下失败的原因", "last_error 有内容", "null");
        Grade.equal("还没到重试的时间就又发了", false, deliver(enterprise, NOW + 4, failing));
        Grade.equal("到了重试的时间却没有发", true, deliver(enterprise, row.nextAt(), failing));
        Grade.equal("重试时正文变了，接收方认不出是同一个事件", bodies.get(0), bodies.get(1));
        Grade.equal("第二次投递以后的次数不对", 2, enterprise.delivery("evt-grade-7").attempts());
    }

    @Test
    @Order(11)
    @DisplayName("对方用 Retry-After 要求等更久时，至少等那么久")
    void honorsRetryAfter() {
        var policy = new RetryPolicy(() -> 0.0);
        for (int status : List.of(429, 503)) {
            long wait = policy.after(1, new Enterprise.Reply(status, 120L), NOW).nextAt() - NOW;
            Grade.check(wait >= 120, "HTTP " + status + " 要求等 120 秒", "至少 120 秒", wait + " 秒");
        }
        long shorter = policy.after(2, new Enterprise.Reply(503, 1L), NOW).nextAt() - NOW;
        inRange("对方说 1 秒就行，也不能比自己的退避还短", 10, 20, shorter);
        long huge = policy.after(1, new Enterprise.Reply(503, 999_999_999L), NOW).nextAt() - NOW;
        Grade.check(huge <= 86_400, "对方要求等三十年，应当有个上限", "最多一天", huge + " 秒");
    }

    @Test
    @Order(12)
    @DisplayName("再发也不会成功的错误直接进死信，临时失败第三次也进死信")
    void deadLetters() throws Exception {
        var policy = new RetryPolicy(() -> 0.0);
        for (int status : List.of(301, 302, 303, 307, 308, 400, 401, 403, 404, 409, 410, 413, 422)) {
            RetryPolicy.Next next = policy.after(1, new Enterprise.Reply(status, null), NOW);
            Grade.equal("HTTP " + status + " 再发多少次都一样，应当直接进死信", "dead_letter", next.status());
            Grade.equal("进了死信就不再安排下一次", null, next.nextAt());
        }
        for (Enterprise.Reply reply : temporary()) {
            Grade.equal("第三次还是失败，应当进死信", "dead_letter", policy.after(3, reply, NOW).status());
        }
        for (int status : List.of(200, 202, 204)) {
            Grade.equal("HTTP " + status + " 是成功", "sent",
                    policy.after(3, new Enterprise.Reply(status, null), NOW).status());
        }

        var enterprise = enterprise(() -> 0.0);
        enterprise.approve(event, NOW);
        var sends = new AtomicInteger();
        Enterprise.Sender rejecting = (body, now) -> {
            sends.incrementAndGet();
            return new Enterprise.Reply(400, null);
        };
        deliver(enterprise, NOW, rejecting);
        var row = enterprise.delivery("evt-grade-7");
        Grade.equal("得到 400 以后的状态不对", "dead_letter", row.status());
        Grade.check(row.lastError() != null && row.lastError().contains("400"),
                "死信里看不出是什么错误", "last_error 里有 400", row.lastError());
        Grade.equal("进了死信还在投递", false, deliver(enterprise, NOW + 99_999, rejecting));
        Grade.equal("进了死信还在投递", 1, sends.get());
        Grade.equal("投递失败不该动审批本身", "APPROVED", enterprise.decision("INC-907"));
    }

    @Test
    @Order(13)
    @DisplayName("投递地址只接受 https，而且每个 IP 都在公网")
    void checksTargets() throws Exception {
        var asked = new ArrayList<String>();
        for (String ip : List.of("93.184.215.14", "8.8.8.8", "172.32.0.1", "100.128.0.1", "192.169.0.1",
                "2606:4700:4700::1111", "2001:4860:4860::8888")) {
            var policy = policy(asked, ip);
            Grade.equal(ip + " 是公网地址，应当可以用", List.of(InetAddress.getByName(ip)),
                    Grade.doesNotThrow(ip + " 是公网地址，应当可以用",
                            () -> policy.check(URI.create("https://hooks.example.com/events"))));
        }
        for (String ip : List.of("127.0.0.1", "127.9.9.9", "10.0.0.8", "172.16.0.1", "172.31.255.255",
                "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255",
                "::1", "::", "fe80::1", "fc00::1", "fd12:3456::1", "::ffff:10.0.0.8", "ff02::1")) {
            var policy = policy(asked, ip);
            Grade.throwsException(IOException.class, "域名解析到 " + ip + "，不是公网地址，应当拒绝",
                    () -> policy.check(URI.create("https://hooks.example.com/events")));
        }
        var mixed = policy(asked, "93.184.215.14", "10.0.0.8");
        Grade.throwsException(IOException.class, "两个 IP 里有一个在内网，应当拒绝",
                () -> mixed.check(URI.create("https://hooks.example.com/events")));
        asked.clear();
        var good = policy(asked, "93.184.215.14");
        for (String url : List.of("http://hooks.example.com/", "ftp://hooks.example.com/", "file:///etc/passwd",
                "//hooks.example.com/", "https:///events")) {
            Grade.throwsException(IOException.class, url + " 应当拒绝", () -> good.check(URI.create(url)));
        }
        Grade.equal("协议不对的地址，不用去解析域名", List.of(), asked);
        good.check(URI.create("https://hooks.example.com:8443/events"));
        Grade.equal("应当只解析一次，解析的是地址里的主机名", List.of("hooks.example.com"), asked);
    }

    // ---------- 判题用的工具 ----------

    private Enterprise enterprise(DoubleSupplier random) throws SQLException {
        return new Enterprise(enterpriseFile, new RetryPolicy(random));
    }

    private Receiver receiver() throws SQLException {
        return new Receiver(receiverFile, new Webhook(Map.of("old", OLD_KEY)));
    }

    private static int receive(Receiver receiver, byte[] body, long now) throws Exception {
        String stamp = Long.toString(now);
        return receiver.receive("old", stamp, expected(OLD_KEY, stamp, body), body, now);
    }

    private static boolean deliver(Enterprise enterprise, long now, Enterprise.Sender sender) throws Exception {
        return Grade.within(LIMIT, "deliverNext 没有返回：发请求时不要占着数据库", () -> enterprise.deliverNext(now, sender));
    }

    private static TargetPolicy policy(List<String> asked, String... ips) {
        return new TargetPolicy(host -> {
            asked.add(host);
            var addresses = new ArrayList<InetAddress>();
            for (String ip : ips) addresses.add(InetAddress.getByName(ip));
            return addresses;
        });
    }

    private static List<Enterprise.Reply> temporary() {
        var replies = new ArrayList<Enterprise.Reply>();
        replies.add(null);
        for (int status : List.of(408, 429, 500, 502, 503, 504)) replies.add(new Enterprise.Reply(status, null));
        return replies;
    }

    private static void inRange(String event, long from, long to, long actual) {
        Grade.check(actual >= from && actual <= to, event, from + "～" + to + " 秒", actual + " 秒");
    }

    /** 判题自己算的签名，不经过练习代码。 */
    private static String expected(byte[] key, String timestamp, byte[] body) throws Exception {
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(key, "HmacSHA256"));
        mac.update((timestamp + ".").getBytes(StandardCharsets.UTF_8));
        return "sha256=" + HexFormat.of().formatHex(mac.doFinal(body));
    }

    private static void execute(Path file, String sql) throws SQLException {
        try (var db = DriverManager.getConnection("jdbc:sqlite:" + file.toAbsolutePath());
                var statement = db.createStatement()) {
            statement.executeUpdate(sql);
        }
    }

    private static void background(Runnable task) {
        Thread thread = new Thread(task, "grade-background");
        thread.setDaemon(true);
        thread.start();
    }

    /** 等 task 走到判题扣住它的地方；它自己先结束了，就不用再等。 */
    private static void awaitHeld(CountDownLatch held, FutureTask<?> task, String what) throws Exception {
        long deadline = System.nanoTime() + LIMIT.toNanos();
        while (!held.await(5, TimeUnit.MILLISECONDS)) {
            if (task.isDone()) result(task, what);
            Grade.check(!task.isDone() && System.nanoTime() < deadline, "判题没有等到" + what, "发出请求", "没有发出");
        }
    }

    private static <T> T result(FutureTask<T> task, String what) throws Exception {
        try {
            return Grade.waitingFor(what + " 返回", () -> task.get(LIMIT.toSeconds(), TimeUnit.SECONDS));
        } catch (ExecutionException failure) {
            if (failure.getCause() instanceof Exception exception) throw exception;
            if (failure.getCause() instanceof Error error) throw error;
            throw failure;
        }
    }
}
