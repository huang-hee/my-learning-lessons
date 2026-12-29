package com.mll.lesson;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.URLDecoder;
import java.net.http.HttpClient;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.Callable;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import mll.lessonkit.Grade;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestMethodOrder;

@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class GradeTest {
    private static final Duration LIMIT = Duration.ofSeconds(8);
    private static final Instant START = Instant.parse("2026-03-09T11:00:00Z");
    private static final String ISSUES = "issues:write";
    private static final String CONTACTS = "contacts:write";
    private static final Scope LIN = new Scope("travel", "lin", "shanghai");
    private static final Content CONTENT = new Content("上海住宿超标复核", "超过上限 30 元");

    private Registration travel;
    private Registration finance;
    private FakeEnterprise enterprise;
    private FakeClock clock;
    private HttpClient http;
    private TokenClient tokens;

    @BeforeEach
    void start() throws IOException {
        // 密钥里带着冒号、加号、百分号：没有编码就拼进请求头的写法会被认成别的密钥
        travel = new Registration("travel:app", "s3cret:+%中 /");
        finance = new Registration("finance-app", "finance-secret");
        enterprise = new FakeEnterprise();
        clock = new FakeClock();
        http = HttpClient.newBuilder().proxy(HttpClient.Builder.NO_PROXY).build();
        tokens = new TokenClient(enterprise.url().resolve("/oauth/token"), http, clock);
    }

    @AfterEach
    void stop() {
        enterprise.close();
        http.shutdownNow();
    }

    // ---------- 第 1 步 ----------

    @Test
    @Order(1)
    @DisplayName("用应用凭据和 client_credentials 向授权服务器换到令牌")
    void exchangesCredentials() throws Exception {
        // 授权服务器处理请求用了 2 秒，回答到达时时钟已经走过去了
        enterprise.beforeTokenAnswer = () -> clock.set(START.plusSeconds(2));
        AccessToken token = Grade.within(LIMIT, "exchange 没有返回", () -> tokens.exchange(travel, ISSUES));
        Grade.equal("exchange 应当只请求一次授权服务器", 1, enterprise.tokenRequests.size());
        TokenRequest request = enterprise.tokenRequests.getFirst();
        Grade.equal("请求方法不对", "POST", request.method());
        Grade.check(request.contentType() != null
                        && request.contentType().startsWith("application/x-www-form-urlencoded"),
                "Content-Type 不对：授权服务器收的是表单，不是 JSON",
                "application/x-www-form-urlencoded", request.contentType());
        Grade.equal("表单里的 grant_type 不对", "client_credentials", request.form().get("grant_type"));
        Grade.equal("表单里的 scope 不对", ISSUES, request.form().get("scope"));
        Grade.equal("授权服务器解出来的应用编号不对：编号和密钥要各自做表单编码，再用冒号连起来做 Base64",
                travel.clientId(), request.clientId());
        Grade.check(travel.clientSecret().equals(request.clientSecret()),
                "授权服务器解出来的密钥和登记的不一样：编号和密钥要各自做表单编码，再用冒号连起来做 Base64",
                "和登记的密钥相同", "不同");
        Grade.equal("返回的令牌不是授权服务器发的那张", "token-1", token.value());
        Grade.equal("到期时间不对：从发出请求前的时刻算起，加上 expires_in 秒，不从收到回答时算", START.plusSeconds(300), token.expiresAt());
    }

    @Test
    @Order(2)
    @DisplayName("授权服务器拒绝或回答不完整时报告失败，说明里没有密钥和令牌")
    void rejectsBadTokenAnswers() throws Exception {
        Grade.within(LIMIT, "exchange 没有返回", () -> tokens.exchange(travel, ISSUES));
        String good = "\"access_token\":\"leakytoken\",\"token_type\":\"Bearer\",\"expires_in\":300";
        Map<String, Answer> answers = new java.util.LinkedHashMap<>();
        answers.put("状态码是 401", new Answer(401, "{\"error\":\"invalid_client\"}"));
        answers.put("状态码是 503", new Answer(503, "{" + good + "}"));
        answers.put("回答不是 JSON", new Answer(200, "leakytoken"));
        answers.put("没有 access_token", new Answer(200, "{\"token_type\":\"Bearer\",\"expires_in\":300}"));
        answers.put("token_type 不是 Bearer", new Answer(200, "{" + good.replace("Bearer", "mac") + "}"));
        answers.put("没有 expires_in", new Answer(200, "{" + good.replace(",\"expires_in\":300", "") + "}"));
        answers.put("给的 scope 里没有要的权限", new Answer(200, "{" + good + ",\"scope\":\"issues:read\"}"));
        answers.put("给的 scope 只是开头和要的一样", new Answer(200, "{" + good + ",\"scope\":\"issues:write-draft\"}"));
        for (var bad : answers.entrySet()) {
            enterprise.nextTokenAnswer = bad.getValue();
            EnterpriseException failure = Grade.throwsException(EnterpriseException.class,
                    bad.getKey() + "，exchange 应当报告失败",
                    () -> Grade.within(LIMIT, "exchange 没有返回", () -> tokens.exchange(travel, ISSUES)));
            for (Throwable cause = failure; cause != null; cause = cause.getCause()) {
                String text = String.valueOf(cause.getMessage());
                Grade.check(!text.contains("leakytoken") && !text.contains(travel.clientSecret()),
                        bad.getKey() + "时，异常或它的 cause 的说明里带着密钥或令牌，会跟着日志泄露出去",
                        "说明里没有密钥和令牌", "说明里有");
            }
        }
        enterprise.nextTokenAnswer = new Answer(200, "{" + good.replace("Bearer", "bearer") + "}");
        AccessToken token = Grade.doesNotThrow("token_type 写成小写、没有写 scope 都是合法的回答",
                () -> tokens.exchange(travel, ISSUES));
        Grade.equal("返回的令牌不对", "leakytoken", token.value());
        enterprise.nextTokenAnswer = new Answer(200, "{" + good + ",\"scope\":\"issues:read issues:write\"}");
        Grade.doesNotThrow("scope 里用空格隔开几种权限，有一种是要的就行", () -> tokens.exchange(travel, ISSUES));
    }

    // ---------- 第 2 步 ----------

    @Test
    @Order(3)
    @DisplayName("没到期的令牌重复使用，不同凭据和权限各用各的")
    void reusesTokens() throws Exception {
        AccessToken first = tokenFor(travel, ISSUES);
        Grade.equal("第二次取令牌没有用缓存里的", first.value(), tokenFor(travel, ISSUES).value());
        Grade.equal("取两次同样的令牌，请求授权服务器的次数不对", 1, enterprise.tokenRequests.size());
        tokenFor(travel, CONTACTS);
        Grade.equal("要另一种权限时没有另换一张", List.of(ISSUES, CONTACTS), enterprise.scopes());
        String other = tokenFor(finance, ISSUES).value();
        Grade.equal("另一个租户的凭据拿到了别人的令牌", "finance-app", enterprise.ownerOf(other));
        Grade.equal("回头再取第一张，应当还在缓存里", first.value(), tokenFor(travel, ISSUES).value());
        Grade.equal("三种令牌各换一次就够了", 3, enterprise.tokenRequests.size());
    }

    @Test
    @Order(4)
    @DisplayName("剩余时间不到 30 秒就提前换一张")
    void renewsEarly() throws Exception {
        String first = tokenFor(travel, ISSUES).value();
        clock.set(START.plusSeconds(269));
        Grade.equal("还剩 31 秒，不用换", first, tokenFor(travel, ISSUES).value());
        clock.set(START.plusSeconds(271));
        AccessToken renewed = tokenFor(travel, ISSUES);
        Grade.equal("还剩 29 秒，应当提前换一张", "token-2", renewed.value());
        Grade.equal("新令牌的到期时间不对", START.plusSeconds(571), renewed.expiresAt());
        clock.set(START.plusSeconds(540));
        Grade.equal("新令牌还剩 31 秒，不用再换", "token-2", tokenFor(travel, ISSUES).value());
    }

    @Test
    @Order(5)
    @DisplayName("几个线程同时要同一张令牌，只请求授权服务器一次")
    void mergesConcurrentExchanges() throws Exception {
        CountDownLatch release = enterprise.holdToken(travel.clientId());
        List<FutureTask<AccessToken>> tasks = new ArrayList<>();
        List<Thread> threads = new ArrayList<>();
        try {
            for (int i = 0; i < 3; i++) {
                var task = new FutureTask<>(() -> tokens.tokenFor(travel, ISSUES));
                tasks.add(task);
                threads.add(background(task));
                if (i == 0) awaitHeld(enterprise.held, task, "第一个线程换令牌的请求到达授权服务器");
            }
            // 三个线程都停下来等了才放行：没有合并的写法，这时已经决定自己去换
            for (Thread thread : threads) awaitParked(thread);
        } finally {
            release.countDown();
        }
        for (var task : tasks) {
            Grade.equal("几个线程拿到的不是同一张令牌", "token-1", result(task, "tokenFor").value());
        }
        Grade.equal("几个线程同时要同一张令牌，请求授权服务器的次数不对", 1, enterprise.tokenRequests.size());

        // 两个线程都用这一张得到了 401，先后来换：后来的那个应当拿走前一个刚换好的
        AccessToken rejected = result(tasks.getFirst(), "tokenFor");
        for (int i = 0; i < 2; i++) {
            Grade.equal("拿着同一张被拒绝的令牌来换，应当都得到新换的那一张", "token-2",
                    Grade.within(LIMIT, "replace 没有返回", () -> tokens.replace(travel, ISSUES, rejected)).value());
        }
        Grade.equal("拿着同一张被拒绝的令牌先后来换两次，只该再请求授权服务器一次：第二次把刚换好的扔掉了",
                2, enterprise.tokenRequests.size());
    }

    @Test
    @Order(6)
    @DisplayName("一个租户换令牌很慢时，别的租户照常拿到令牌")
    void keepsTenantsApart() throws Exception {
        String cached = tokenFor(finance, ISSUES).value();
        CountDownLatch release = enterprise.holdToken(travel.clientId());
        var slow = new FutureTask<>(() -> tokens.tokenFor(travel, ISSUES));
        background(slow);
        try {
            awaitHeld(enterprise.held, slow, "travel 换令牌的请求到达授权服务器");
            Duration quick = Duration.ofSeconds(2);
            Grade.equal("finance 的令牌不对", cached, Grade.within(quick,
                    "travel 的授权服务器还没回答，finance 取缓存里的令牌也被挡住了",
                    () -> tokens.tokenFor(finance, ISSUES)).value());
            Grade.equal("finance 换到的令牌不对", "finance-app", enterprise.ownerOf(Grade.within(quick,
                    "travel 的授权服务器还没回答，finance 换另一张令牌也被挡住了",
                    () -> tokens.tokenFor(finance, CONTACTS)).value()));
        } finally {
            release.countDown();
        }
        result(slow, "tokenFor");
    }

    // ---------- 第 3 步 ----------

    @Test
    @Order(7)
    @DisplayName("令牌失效时换一张，沿用操作编号只重发一次")
    void replacesRejectedToken() throws Exception {
        var client = new EnterpriseClient(enterprise.url(), http, tokens);
        Grade.equal("返回的企业编号不对", "INC-1", create(client, ResourceKind.ISSUE, "op-1"));
        enterprise.revoked.add("token-1");
        Grade.equal("令牌失效后没有办成", "INC-2", create(client, ResourceKind.ISSUE, "op-2"));
        List<ApiRequest> sent = enterprise.apiRequests;
        Grade.equal("用过的令牌不对：第二次建单先用缓存里的，被拒绝后换一张再发一次",
                List.of("token-1", "token-1", "token-2"), sent.stream().map(ApiRequest::token).toList());
        Grade.equal("重发时换了操作编号，企业系统会当成另一次操作",
                List.of("op-1", "op-2", "op-2"), sent.stream().map(ApiRequest::operationId).toList());
        Grade.equal("重发的内容和第一次不同", sent.get(1).body(), sent.get(2).body());

        enterprise.rejectEveryToken = true;
        int before = sent.size();
        EnterpriseException failure = Grade.throwsException(EnterpriseException.class,
                "换了一张还是被拒绝，应当报告失败", () -> create(client, ResourceKind.ISSUE, "op-3"));
        Grade.equal("异常里的状态码不对", 401, failure.status());
        Grade.equal("换了一张还是被拒绝，不能没完没了地重发", 2, sent.size() - before);
    }

    @Test
    @Order(8)
    @DisplayName("权限不足或服务出错时报告失败，不换令牌也不重发")
    void doesNotRetryOtherFailures() throws Exception {
        var client = new EnterpriseClient(enterprise.url(), http, tokens);
        Grade.equal("返回的企业编号不对", "CRM-1", create(client, ResourceKind.CRM_CONTACT, "op-1"));
        Grade.equal("建 CRM 联系人时要的权限不对", List.of(CONTACTS), enterprise.scopes());
        Grade.equal("建 CRM 联系人的地址不对", "/api/contacts", enterprise.apiRequests.getFirst().path());
        // 这里的 401 在响应头里没有写 invalid_token，说的不是令牌失效
        for (int status : List.of(401, 403, 409, 503)) {
            String answer = "企业系统返回 " + status + (status == 401 ? "，响应头里没有 invalid_token" : "");
            enterprise.nextApiStatus = status;
            int before = enterprise.apiRequests.size();
            EnterpriseException failure = Grade.throwsException(EnterpriseException.class, answer + "，应当报告失败",
                    () -> create(client, ResourceKind.CRM_CONTACT, "op-" + status));
            Grade.equal("异常里的状态码不对", status, failure.status());
            Grade.equal(answer + "，换一张令牌也没用，不该重发",
                    1, enterprise.apiRequests.size() - before);
        }
        Grade.equal("这几种失败都和令牌无关，不该再换", 1, enterprise.tokenRequests.size());
    }

    // ---------- 第 4 步 ----------

    @Test
    @Order(9)
    @DisplayName("没有操作权限或租户没装连接器时，企业系统收不到请求")
    void checksBeforeCalling() throws Exception {
        var gateway = new FakeGateway();
        Command issue = command("incidents", ResourceKind.ISSUE, "WO-1");
        Scope stranger = new Scope("unconfigured", "lin", "shanghai");
        var service = service(gateway, Set.of(grant(LIN, issue), grant(stranger, issue)));

        for (Scope other : List.of(new Scope("finance", "lin", "shanghai"),
                new Scope("travel", "wang", "shanghai"), new Scope("travel", "lin", "beijing"))) {
            Grade.equal(other + " 没有授权，却没有被拒绝", Status.DENIED, link(service, other, issue).status());
        }
        Grade.equal("只有工单的授权，却能写 CRM 联系人", Status.DENIED,
                link(service, LIN, command("incidents", ResourceKind.CRM_CONTACT, "WO-1")).status());
        Grade.equal("授权只给了 incidents，却能用 desk", Status.DENIED,
                link(service, LIN, command("desk", ResourceKind.ISSUE, "WO-1")).status());
        Grade.equal("这个租户没有安装连接器，不能用别的租户的配置", Status.NOT_CONFIGURED,
                link(service, stranger, issue).status());
        Grade.equal("被挡下来的推送，不该到达企业系统", List.of(), gateway.calls);

        Grade.equal("有授权也有配置，应当推送成功", Status.CREATED, link(service, LIN, issue).status());
        Grade.equal("推送时用的不是当前租户的应用配置", travel, gateway.calls.getFirst().registration());
    }

    @Test
    @Order(10)
    @DisplayName("映射按完整的键保存，别的归属查不到")
    void keepsMappingsApart() throws Exception {
        var gateway = new FakeGateway();
        Command issue = command("incidents", ResourceKind.ISSUE, "WO-1");
        Command contact = command("incidents", ResourceKind.CRM_CONTACT, "WO-1");
        Command desk = command("desk", ResourceKind.ISSUE, "WO-1");
        Scope beijing = new Scope("travel", "lin", "beijing");
        Scope wang = new Scope("travel", "wang", "shanghai");
        Scope otherTenant = new Scope("finance", "lin", "shanghai");
        var service = service(gateway, Set.of(grant(LIN, issue), grant(LIN, contact), grant(LIN, desk),
                grant(beijing, issue), grant(wang, issue), grant(otherTenant, issue)));

        Map<MappingKey, Mapping> expected = new HashMap<>();
        for (Command each : List.of(issue, contact, desk)) {
            expected.put(each.key(LIN), link(service, LIN, each).mapping());
        }
        for (Scope each : List.of(beijing, wang, otherTenant)) {
            Grade.equal(each + " 还没推送过，却查到了映射", Optional.empty(), service.find(each, issue.key(each)));
            expected.put(issue.key(each), link(service, each, issue).mapping());
        }
        Grade.equal("本地编号都是 WO-1，六个不同的资源应当各建一条",
                6L, expected.values().stream().map(Mapping::externalId).distinct().count());
        for (var each : expected.entrySet()) {
            Grade.equal("查到的映射和推送时返回的不一样", Optional.of(each.getValue()),
                    service.find(each.getKey().scope(), each.getKey()));
        }
        Grade.equal("映射里的内容不对", CONTENT, expected.get(issue.key(LIN)).content());
        Grade.equal("拿着别人的完整键，查到了别人的映射", Optional.empty(), service.find(wang, issue.key(LIN)));
    }

    @Test
    @Order(11)
    @DisplayName("同一份内容不管推几次都只建一条，改了内容报告冲突")
    void createsOnce() throws Exception {
        var gateway = new FakeGateway();
        Command issue = command("incidents", ResourceKind.ISSUE, "WO-1");
        var service = service(gateway, Set.of(grant(LIN, issue)));

        CountDownLatch release = gateway.hold("travel:app");
        var first = new FutureTask<>(() -> service.link(LIN, issue));
        var second = new FutureTask<>(() -> service.link(LIN, command("incidents", ResourceKind.ISSUE, "WO-1")));
        try {
            background(first);
            awaitHeld(gateway.held, first, "第一次推送到达企业系统");
            // 第一个停在「查过映射、还没保存」之间，等第二个也停下来再放行
            awaitParked(background(second));
        } finally {
            release.countDown();
        }
        SyncResult a = result(first, "link");
        SyncResult b = result(second, "link");
        Grade.equal("同一张工单同时推送两次，企业系统收到的请求数不对", 1, gateway.calls.size());
        Grade.equal("先到的应当是新建，后到的应当是重放", Set.of(Status.CREATED, Status.REPLAYED),
                Set.of(a.status(), b.status()));
        Grade.equal("两次推送返回的映射不同", a.mapping(), b.mapping());

        for (Content changed : List.of(new Content("别的标题", CONTENT.description()),
                new Content(CONTENT.title(), "别的说明"))) {
            var command = new Command("incidents", ResourceKind.ISSUE, "WO-1", changed);
            Grade.equal("内容改了，却没有报告冲突", new SyncResult(Status.CONFLICT, null), link(service, LIN, command));
        }
        Grade.equal("报告冲突时不该再请求企业系统", 1, gateway.calls.size());
        Grade.equal("报告冲突以后，原来的映射变了", Optional.of(a.mapping()), service.find(LIN, issue.key(LIN)));
    }

    @Test
    @Order(12)
    @DisplayName("企业系统出错时不留映射，再推一次沿用操作编号")
    void recoversFromFailure() throws Exception {
        var gateway = new FakeGateway();
        Command issue = command("incidents", ResourceKind.ISSUE, "WO-1");
        Command other = command("incidents", ResourceKind.ISSUE, "WO-2");
        var service = service(gateway, Set.of(grant(LIN, issue)));
        gateway.failures.add(new EnterpriseException(503, "停机"));
        gateway.failures.add(new java.net.http.HttpTimeoutException("没有等到回答"));
        for (int i = 0; i < 2; i++) {
            Grade.throwsException(IOException.class, "企业系统没有办成，link 应当把异常抛给调用方",
                    () -> link(service, LIN, issue));
            Grade.equal("没有办成，却留下了映射", Optional.empty(), service.find(LIN, issue.key(LIN)));
        }
        SyncResult retried = link(service, LIN, issue);
        Grade.equal("企业系统恢复以后再推一次，没有成功", Status.CREATED, retried.status());
        link(service, LIN, other);
        List<String> ids = gateway.calls.stream().map(GatewayCall::operationId).toList();
        Grade.check(ids.get(0) != null && !ids.get(0).isBlank(), "操作编号是空的", "每次推送都带操作编号", ids.get(0));
        Grade.equal("上一次可能已经建好了，只是回答没收到；再推一次换了操作编号，就会多建一条",
                List.of(ids.get(0), ids.get(0), ids.get(0)), ids.subList(0, 3));
        Grade.check(!ids.get(3).equals(ids.get(0)), "另一张工单用了同一个操作编号", "每张工单一个", ids.get(3));
        // 进程重启以后内存是空的，操作编号仍要和原来一样
        var restarted = service(gateway, Set.of(grant(LIN, issue)));
        link(restarted, LIN, issue);
        Grade.equal("重启以后再推同一张工单，操作编号变了", ids.get(0), gateway.calls.getLast().operationId());
    }

    @Test
    @Order(13)
    @DisplayName("一个租户的推送卡住时，别的租户照常推送和查询")
    void doesNotBlockOthers() throws Exception {
        var gateway = new FakeGateway();
        Command issue = command("incidents", ResourceKind.ISSUE, "WO-1");
        Scope other = new Scope("finance", "zhou", "beijing");
        var service = service(gateway, Set.of(grant(LIN, issue), grant(other, issue)));
        CountDownLatch release = gateway.hold("travel:app");
        var slow = new FutureTask<>(() -> service.link(LIN, issue));
        background(slow);
        try {
            awaitHeld(gateway.held, slow, "travel 的推送到达企业系统");
            Duration quick = Duration.ofSeconds(2);
            SyncResult pushed = Grade.within(quick,
                    "travel 的推送还在等企业系统，finance 的推送也被挡住了：不要握着共用的锁等网络",
                    () -> service.link(other, issue));
            Grade.equal("finance 的推送没有成功", Status.CREATED, pushed.status());
            Grade.equal("finance 查不到刚推送的映射", Optional.of(pushed.mapping()), Grade.within(quick,
                    "travel 的推送还在等企业系统，finance 的查询也被挡住了",
                    () -> service.find(other, issue.key(other))));
        } finally {
            release.countDown();
        }
        Grade.equal("travel 的推送最后没有成功", Status.CREATED, result(slow, "link").status());
    }

    // ---------- 判题用的工具 ----------

    private AccessToken tokenFor(Registration registration, String scope) throws Exception {
        return Grade.within(LIMIT, "tokenFor 没有返回", () -> tokens.tokenFor(registration, scope));
    }

    private String create(EnterpriseClient client, ResourceKind kind, String operationId) throws Exception {
        return Grade.within(LIMIT, "create 没有返回", () -> client.create(travel, kind, operationId, CONTENT));
    }

    private static SyncResult link(ConnectorService service, Scope scope, Command command) throws Exception {
        return Grade.within(LIMIT, "link 没有返回", () -> service.link(scope, command));
    }

    private ConnectorService service(EnterpriseGateway gateway, Set<Grant> grants) {
        return new ConnectorService(grants, Map.of(
                new ConnectorKey("travel", "incidents"), travel,
                new ConnectorKey("travel", "desk"), travel,
                new ConnectorKey("finance", "incidents"), finance), gateway);
    }

    private static Command command(String connectorId, ResourceKind kind, String localId) {
        return new Command(connectorId, kind, localId, CONTENT);
    }

    private static Grant grant(Scope scope, Command command) {
        return new Grant(scope, command.connectorId(), command.kind());
    }

    private static Thread background(Runnable task) {
        Thread thread = new Thread(task, "grade-background");
        thread.setDaemon(true);
        thread.start();
        return thread;
    }

    /** 等 task 走到判题扣住它的地方；它自己先结束了，就不用再等。 */
    private static void awaitHeld(CountDownLatch held, FutureTask<?> task, String what) throws Exception {
        long deadline = System.nanoTime() + LIMIT.toNanos();
        while (!held.await(5, TimeUnit.MILLISECONDS)) {
            if (task.isDone()) result(task, what);
            Grade.check(!task.isDone() && System.nanoTime() < deadline,
                    "判题没有等到" + what, "发出请求", "没有发出");
        }
    }

    /** 等这个线程停下来：在等锁、等别的线程的结果，或者自己在等网络。 */
    private static void awaitParked(Thread thread) throws Exception {
        Grade.eventually(LIMIT, "同时进来的调用没有停下来等", "在等待", thread::getState,
                state -> state == Thread.State.WAITING || state == Thread.State.TIMED_WAITING
                        || state == Thread.State.BLOCKED || state == Thread.State.TERMINATED);
    }

    private static <T> T result(FutureTask<T> task, String what) throws Exception {
        try {
            return Grade.waitingFor(what + " 返回", () -> task.get(LIMIT.toSeconds(), TimeUnit.SECONDS));
        } catch (java.util.concurrent.ExecutionException failure) {
            if (failure.getCause() instanceof Exception exception) throw exception;
            if (failure.getCause() instanceof Error error) throw error;
            throw failure;
        }
    }

    private static final class FakeClock extends Clock {
        private volatile Instant now = START;

        void set(Instant now) {
            this.now = now;
        }

        @Override
        public Instant instant() {
            return now;
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }
    }

    private record TokenRequest(String method, String contentType, Map<String, String> form,
            String clientId, String clientSecret) {}

    private record ApiRequest(String path, String token, String operationId, String body) {}

    private record Answer(int status, String body) {}

    /** 判题用的企业系统：授权服务器加两个接口，只监听 127.0.0.1。 */
    private static final class FakeEnterprise implements AutoCloseable {
        private static final Pattern OPERATION = Pattern.compile("\"operationId\"\\s*:\\s*\"([^\"]*)\"");
        final List<TokenRequest> tokenRequests = new CopyOnWriteArrayList<>();
        final List<ApiRequest> apiRequests = new CopyOnWriteArrayList<>();
        final Set<String> revoked = java.util.concurrent.ConcurrentHashMap.newKeySet();
        private final Map<String, String> owners = new java.util.concurrent.ConcurrentHashMap<>();
        private final Map<String, String> externalIds = new java.util.concurrent.ConcurrentHashMap<>();
        private final AtomicInteger nextToken = new AtomicInteger(1);
        private final ExecutorService workers = Executors.newVirtualThreadPerTaskExecutor();
        private final HttpServer server;
        volatile Answer nextTokenAnswer;
        volatile Integer nextApiStatus;
        /** 收到换令牌的请求以后、回答之前做的事。 */
        volatile Runnable beforeTokenAnswer = () -> {};
        volatile boolean rejectEveryToken;
        private volatile String heldClient;
        final CountDownLatch held = new CountDownLatch(1);
        private final CountDownLatch release = new CountDownLatch(1);

        FakeEnterprise() throws IOException {
            server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            server.setExecutor(workers);
            server.createContext("/oauth/token", exchange -> reply(exchange, token(exchange)));
            server.createContext("/api/", exchange -> reply(exchange, api(exchange)));
            server.start();
        }

        URI url() {
            return URI.create("http://127.0.0.1:" + server.getAddress().getPort());
        }

        List<String> scopes() {
            return tokenRequests.stream().map(request -> request.form().get("scope")).toList();
        }

        String ownerOf(String token) {
            return owners.get(token);
        }

        /** 这个应用换令牌时先不回答，直到返回的闭锁放行。 */
        CountDownLatch holdToken(String clientId) {
            heldClient = clientId;
            return release;
        }

        private Answer token(HttpExchange exchange) throws IOException {
            String body = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            Map<String, String> form = new HashMap<>();
            for (String field : body.split("&")) {
                String[] pair = field.split("=", 2);
                if (pair.length == 2) form.put(pair[0], decode(pair[1]));
            }
            String[] client = client(exchange.getRequestHeaders().getFirst("Authorization"));
            tokenRequests.add(new TokenRequest(exchange.getRequestMethod(),
                    exchange.getRequestHeaders().getFirst("Content-Type"), form, client[0], client[1]));
            if (client[0] != null && client[0].equals(heldClient)) {
                held.countDown();
                pause(release);
            }
            beforeTokenAnswer.run();
            Answer planned = nextTokenAnswer;
            if (planned != null) {
                nextTokenAnswer = null;
                return planned;
            }
            String token = "token-" + nextToken.getAndIncrement();
            owners.put(token, String.valueOf(client[0]));
            return new Answer(200, "{\"access_token\":\"" + token + "\",\"token_type\":\"Bearer\",\"expires_in\":300"
                    + ",\"scope\":\"" + form.get("scope") + "\"}");
        }

        private static String[] client(String header) {
            if (header == null || !header.startsWith("Basic ")) return new String[] {null, null};
            try {
                String pair = new String(Base64.getDecoder().decode(header.substring(6)), StandardCharsets.UTF_8);
                String[] parts = pair.split(":", 2);
                return parts.length == 2
                        ? new String[] {decode(parts[0]), decode(parts[1])} : new String[] {null, null};
            } catch (IllegalArgumentException malformed) {
                return new String[] {null, null};
            }
        }

        private static String decode(String value) {
            return URLDecoder.decode(value, StandardCharsets.UTF_8);
        }

        private Answer api(HttpExchange exchange) throws IOException {
            String body = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            Matcher operation = OPERATION.matcher(body);
            String operationId = operation.find() ? operation.group(1) : "";
            String path = exchange.getRequestURI().getPath();
            String header = String.valueOf(exchange.getRequestHeaders().getFirst("Authorization"));
            String token = header.replaceFirst("^Bearer ", "");
            apiRequests.add(new ApiRequest(path, token, operationId, body));
            if (rejectEveryToken || !owners.containsKey(token) || revoked.contains(token)) {
                exchange.getResponseHeaders().set("WWW-Authenticate",
                        "Bearer realm=\"enterprise\", error=\"invalid_token\", error_description=\"revoked\"");
                return new Answer(401, "{\"error\":\"invalid_token\"}");
            }
            Integer planned = nextApiStatus;
            if (planned != null) {
                nextApiStatus = null;
                exchange.getResponseHeaders().set("WWW-Authenticate", "Bearer realm=\"enterprise\"");
                return new Answer(planned, "{\"error\":\"planned\"}");
            }
            String prefix = path.endsWith("contacts") ? "CRM-" : "INC-";
            String id = externalIds.computeIfAbsent(operationId, any -> prefix + (externalIds.size() + 1));
            return new Answer(201, "{\"externalId\":\"" + id + "\"}");
        }

        private static void reply(HttpExchange exchange, Answer answer) throws IOException {
            try (exchange) {
                byte[] bytes = answer.body().getBytes(StandardCharsets.UTF_8);
                exchange.sendResponseHeaders(answer.status(), bytes.length);
                exchange.getResponseBody().write(bytes);
            }
        }

        @Override
        public void close() {
            release.countDown();
            server.stop(0);
            workers.shutdownNow();
        }
    }

    private record GatewayCall(Registration registration, ResourceKind kind, String operationId, Content content) {}

    /** 第 4 步单独判 ConnectorService，不经过网络。 */
    private static final class FakeGateway implements EnterpriseGateway {
        final List<GatewayCall> calls = new CopyOnWriteArrayList<>();
        final java.util.Queue<IOException> failures = new java.util.concurrent.ConcurrentLinkedQueue<>();
        final CountDownLatch held = new CountDownLatch(1);
        private final CountDownLatch release = new CountDownLatch(1);
        private volatile String heldClient;

        CountDownLatch hold(String clientId) {
            heldClient = clientId;
            return release;
        }

        @Override
        public String create(Registration registration, ResourceKind kind, String operationId, Content content)
                throws IOException {
            calls.add(new GatewayCall(registration, kind, operationId, content));
            int number = calls.size();
            if (registration.clientId().equals(heldClient)) {
                held.countDown();
                pause(release);
            }
            IOException failure = failures.poll();
            if (failure != null) throw failure;
            return (kind == ResourceKind.ISSUE ? "INC-" : "CRM-") + number;
        }
    }

    private static void pause(CountDownLatch until) throws IOException {
        try {
            if (!until.await(20, TimeUnit.SECONDS)) throw new IOException("判题没有放行");
        } catch (InterruptedException stopped) {
            Thread.currentThread().interrupt();
            throw new java.io.InterruptedIOException();
        }
    }
}
