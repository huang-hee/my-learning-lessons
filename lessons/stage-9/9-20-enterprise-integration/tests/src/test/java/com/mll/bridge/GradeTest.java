package com.mll.bridge;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.mll.bridge.JudgeEnterprise.Mode;
import com.mll.bridge.JudgeIdp.Tamper;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpRequest.BodyPublisher;
import java.net.http.HttpRequest.BodyPublishers;
import java.net.http.HttpResponse;
import java.net.http.HttpResponse.BodyHandlers;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CompletableFuture;
import java.util.function.UnaryOperator;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import mll.lessonkit.Grade;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.logging.LogLevel;
import org.springframework.boot.logging.LoggingSystem;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

@SpringBootTest(
        classes = BridgeApplication.class,
        webEnvironment = WebEnvironment.RANDOM_PORT,
        properties = {
            "logging.level.root=off",
            "logging.level.com.mll.bridge=off",
            "server.address=127.0.0.1",
            "bridge.workers=false",
            "bridge.enterprise.timeout=500ms",
            "bridge.enterprise.max-failures=4",
            "bridge.enterprise.give-up-after=24h",
            "bridge.enterprise.retry-delay=1s",
            "bridge.enterprise.breaker-failures=3",
            "bridge.enterprise.breaker-open=10s",
            "bridge.enterprise.max-pause=10m"
        })
@Import(GradeTest.JudgeTime.class)
class GradeTest {
    // 密钥都是这次判题现生成的
    private static final String IDP_SECRET = random();
    private static final String API_KEY = random();
    private static final String WEBHOOK_SECRET = random();

    private static final JudgeDatabase DATABASE = JudgeDatabase.start();
    private static final JudgeIdp IDP = startIdp();
    private static final JudgeEnterprise ENTERPRISE = new JudgeEnterprise();
    private static final JudgeClock CLOCK = new JudgeClock();
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final HttpClient HTTP = HttpClient.newHttpClient();
    private static Connection judge;
    private static int round;

    @TestConfiguration
    static class JudgeTime {
        @Bean
        @Primary
        Clock judgeClock() {
            return CLOCK;
        }
    }

    @DynamicPropertySource
    static void settings(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", () -> DATABASE.url);
        registry.add("spring.datasource.username", () -> DATABASE.user);
        registry.add("spring.datasource.password", () -> DATABASE.password);
        registry.add("IDP_ISSUER", IDP::issuer);
        registry.add("IDP_CLIENT_SECRET", () -> IDP_SECRET);
        registry.add("ENTERPRISE_BASE_URL", ENTERPRISE::url);
        registry.add("ENTERPRISE_API_KEY", () -> API_KEY);
        registry.add("WEBHOOK_SECRET", () -> WEBHOOK_SECRET);
    }

    @LocalServerPort
    private int port;

    @Autowired
    private ApprovalService approvals;

    @Autowired
    private Outbox outbox;

    @Autowired
    private OutboxDispatcher dispatcher;

    @Autowired
    private CircuitBreaker breaker;

    @Autowired
    private InboxProcessor inbox;

    // ---- 准备 ----

    private static String random() {
        return (UUID.randomUUID() + "" + UUID.randomUUID()).replace("-", "");
    }

    private static JudgeIdp startIdp() {
        try {
            return JudgeIdp.start(0, IDP_SECRET);
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    @BeforeAll
    static void connect() throws SQLException {
        judge = DATABASE.connect();
        execute("set lock_timeout = '3s'");
    }

    @AfterAll
    static void stop() throws SQLException {
        judge.close();
        ENTERPRISE.close();
        IDP.close();
    }

    /** 被测服务会把请求编号写回响应头，借它确认连上的是这次启动的。 */
    private void sameProcess() {
        String id = UUID.randomUUID().toString();
        String echoed = JudgeBrowser.header(
                raw("GET", "/healthz", null, "X-Request-Id", id), "X-Request-Id");
        if (!id.equals(echoed)) {
            throw Grade.environment("判题启动了服务，连 127.0.0.1:" + port
                    + " 得到的却不是它的回答，端口可能被别的程序占了");
        }
    }

    /** 每条用例从空的表开始，时间拨到上一条之后很久，熔断器因此是合上的。 */
    @BeforeEach
    void reset() throws SQLException {
        if (round == 0) sameProcess();
        IDP.tamper = Tamper.NONE;
        ENTERPRISE.reset();
        execute("truncate approvals, outbox, inbox, audit");
        CLOCK.set(Duration.ofDays(++round));
        try {
            breaker.succeeded();
        } catch (RuntimeException notWritten) {
            // 还没写到这一步
        }
    }

    // ---- 数据库 ----

    private static void execute(String sql) throws SQLException {
        try (var statement = judge.createStatement()) {
            statement.execute(sql);
        }
    }

    /** 查出一列，用顿号连起来，一行也没有时是（没有）。 */
    private static String read(String sql, String... values) throws SQLException {
        try (Connection connection = DATABASE.connect();
                PreparedStatement query = connection.prepareStatement(sql)) {
            for (int i = 0; i < values.length; i++) query.setString(i + 1, values[i]);
            List<String> rows = new ArrayList<>();
            try (ResultSet found = query.executeQuery()) {
                while (found.next()) rows.add(found.getString(1));
            }
            return rows.isEmpty() ? "（没有）" : String.join("、", rows);
        }
    }

    private static int count(String table) throws SQLException {
        return Integer.parseInt(read("select count(*) from " + table));
    }

    /** 让这张表暂时写不进去，做完 work 再恢复。 */
    private static void refusingInserts(String table, Callable<Void> work) throws Exception {
        execute("create or replace function judge_refuse() returns trigger language plpgsql"
                + " as $$ begin raise exception '磁盘写不进去'; end $$");
        execute("create trigger judge_refuse before insert on " + table
                + " for each row execute function judge_refuse()");
        try {
            work.call();
        } finally {
            execute("drop trigger judge_refuse on " + table);
        }
    }

    /** 锁住这张申请单，做完 work 再放开。 */
    private static <T> T holding(String approvalId, Callable<T> work) throws Exception {
        judge.setAutoCommit(false);
        try (var query = judge.prepareStatement("select id from approvals where id = ? for update")) {
            query.setString(1, approvalId);
            query.executeQuery();
            return work.call();
        } finally {
            judge.commit();
            judge.setAutoCommit(true);
        }
    }

    private static int waitingForLock() {
        try {
            return Integer.parseInt(read(
                    "select count(*) from pg_stat_activity where wait_event_type = 'Lock'"));
        } catch (SQLException e) {
            throw new IllegalStateException(e);
        }
    }

    // ---- HTTP ----

    private JudgeBrowser browser() {
        return new JudgeBrowser("http://127.0.0.1:" + port);
    }

    private static JsonNode json(HttpResponse<String> response) {
        try {
            JsonNode node = JSON.readTree(response.body());
            return node == null ? JSON.createObjectNode() : node;
        } catch (IOException notJson) {
            return JSON.createObjectNode();
        }
    }

    private static String shown(HttpResponse<String> response) {
        String body = response.body().strip();
        if (body.length() > 200) body = body.substring(0, 200) + "…";
        String location = JudgeBrowser.location(response);
        return "状态码 " + response.statusCode()
                + (location.isEmpty() ? "" : "，跳到 " + location.replaceAll("\\?.*", "?…"))
                + (body.isEmpty() ? "，没有内容" : "，内容 " + body);
    }

    private static void status(String note, int expected, HttpResponse<String> response) {
        Grade.check(response.statusCode() == expected, note, "状态码 " + expected, shown(response));
    }

    private static void refused(String note, int expected, String code, HttpResponse<String> response) {
        boolean same = response.statusCode() == expected
                && code.equals(json(response).path("error").path("code").asText());
        Grade.check(same, note, "状态码 " + expected + "，error.code 是 " + code, shown(response));
    }

    /** 走完登录：在身份提供方选 user，一路跟着跳转，直到不再跳。callback 可以改掉回调地址。 */
    private static HttpResponse<String> login(
            JudgeBrowser browser, String user, UnaryOperator<String> callback) {
        HttpResponse<String> response = browser.get("/oauth2/authorization/company");
        Grade.check(JudgeBrowser.location(response).startsWith(IDP.issuer() + "/authorize"),
                "打开 /oauth2/authorization/company，应当被带到身份提供方登录",
                "跳转到 " + IDP.issuer() + "/authorize?…", shown(response));
        HttpResponse<String> chosen = browser.get(JudgeBrowser.location(response) + "&user=" + user);
        String back = JudgeBrowser.location(chosen);
        Grade.check(!back.isEmpty(), "身份提供方不接受这个登录请求",
                "带着授权码跳回本站", shown(chosen));
        return browser.get(callback.apply(back));
    }

    private static String whoami(JudgeBrowser browser) {
        HttpResponse<String> me = browser.get("/api/me");
        return me.statusCode() == 200 ? json(me).path("name").asText() : "没有登录";
    }

    private JudgeBrowser loggedIn(String user) {
        JudgeBrowser browser = browser();
        HttpResponse<String> last = login(browser, user, url -> url);
        Grade.check(user.equals(whoami(browser)), "正常登录应当成功",
                "GET /api/me 返回 " + user,
                whoami(browser) + "；身份提供方跳回来以后：" + shown(last));
        return browser;
    }

    private static final java.util.Map<String, JudgeBrowser> PEOPLE = new java.util.HashMap<>();

    /** 登录过的人接着用原来的会话。 */
    private JudgeBrowser person(String user) {
        JudgeBrowser known = PEOPLE.get(user);
        if (known == null || !user.equals(whoami(known))) PEOPLE.put(user, known = loggedIn(user));
        return known;
    }

    private static HttpResponse<String> post(
            JudgeBrowser browser, String url, String body, String... headers) {
        JsonNode csrf = json(browser.get("/api/me")).path("csrf");
        List<String> all = new ArrayList<>(List.of(headers));
        all.addAll(List.of("Content-Type", "application/json"));
        if (!csrf.isMissingNode()) {
            all.addAll(List.of(csrf.path("headerName").asText(), csrf.path("token").asText()));
        }
        return browser.send("POST", url, body, all.toArray(String[]::new));
    }

    private static String draft(String ticketId, String title) {
        return JSON.createObjectNode().put("ticketId", ticketId).put("title", title).toString();
    }

    private static HttpResponse<String> submit(JudgeBrowser browser, String key, String body) {
        return post(browser, "/api/approvals", body, "Idempotency-Key", key);
    }

    private String submitted(JudgeBrowser browser) {
        HttpResponse<String> created =
                submit(browser, UUID.randomUUID().toString(), draft("WO-1001", "上海住宿超标复核"));
        status("提交一张新的申请", 201, created);
        return json(created).path("id").asText();
    }

    private static HttpResponse<String> decide(JudgeBrowser browser, String id, String decision) {
        return post(browser, "/api/approvals/" + id + "/decision",
                "{\"decision\":\"" + decision + "\",\"reason\":\"差额 30 元\"}");
    }

    private String approved() {
        String id = submitted(person("ada"));
        status("批准人批准别人的申请", 200, decide(person("bob"), id, "APPROVED"));
        return id;
    }

    private static JsonNode approval(JudgeBrowser browser, String id) {
        return json(browser.get("/api/approvals/" + id));
    }

    // ---- 第 1 步 ----

    @Test
    @DisplayName("缺少任何一个密钥，或者 WEBHOOK_SECRET 短于 32 个字符，服务都拒绝启动，说出是哪一个，不打印它的值")
    void refusesToStart() {
        refusesToStart("IDP_CLIENT_SECRET", null, "client-?secret");
        refusesToStart("ENTERPRISE_API_KEY", null, "api-?key");
        refusesToStart("WEBHOOK_SECRET", null, "webhook\\.secret");
        refusesToStart("WEBHOOK_SECRET", random().substring(0, 31), "webhook\\.secret");
    }

    @Test
    @DisplayName("密钥首尾多了换行或空格，去掉再用；中间有换行、控制字符或全角字符，拒绝启动；启动失败的说明和日志里都不出现密钥")
    void dirtySecrets() {
        refusesToStart("ENTERPRISE_API_KEY", broken("\n"), "api-?key");
        refusesToStart("WEBHOOK_SECRET", broken("\u0007"), "webhook\\.secret");
        refusesToStart("IDP_CLIENT_SECRET", broken("，"), "client-?secret");

        List<String> args = arguments();
        args.replaceAll(arg -> arg.matches("--(IDP_CLIENT_SECRET|ENTERPRISE_API_KEY|WEBHOOK_SECRET)=.*")
                ? arg.replace("=", "= ") + "\r\n" : arg);
        String[] settings = {""};
        String log = logOf(args, context -> {
            settings[0] = String.valueOf(context.getBean(BridgeProperties.class));
            JudgeBrowser ada = new JudgeBrowser(site(context));
            login(ada, "ada", url -> url);
            Grade.equal("三个密钥的开头都多了空格、末尾都多了换行。去掉以后，ada 应当能登录", "ada", whoami(ada));
        });
        noSecrets("三个密钥首尾有空白，启动并登录一次，日志", log);
        noSecrets("把 BridgeProperties 打印出来，内容", settings[0]);
    }

    /** 一个够长、中间夹着 middle 的密钥。 */
    private static String broken(String middle) {
        return random() + middle + random();
    }

    private static void noSecrets(String what, String text) {
        for (String secret : List.of(IDP_SECRET, API_KEY, WEBHOOK_SECRET)) {
            Grade.check(!text.contains(secret), what + "里不该有密钥", "没有密钥，要写就写成 ***", "有一个密钥的原文");
        }
    }

    /** 打开日志启动一个服务，做完 work 就关掉，返回这期间打印的内容。起不来时抛出原来的异常。 */
    private static String logOf(List<String> args, java.util.function.Consumer<ConfigurableApplicationContext> work) {
        java.io.PrintStream original = System.out;
        var printed = new java.io.ByteArrayOutputStream();
        args.removeIf(arg -> arg.startsWith("--logging.level"));
        args.add("--logging.level.root=info");
        System.setOut(new java.io.PrintStream(printed, true, StandardCharsets.UTF_8));
        try (ConfigurableApplicationContext context = start(args)) {
            work.accept(context);
        } catch (RuntimeException e) {
            e.addSuppressed(new IllegalStateException(printed.toString(StandardCharsets.UTF_8)));
            throw e;
        } finally {
            System.setOut(original);
            // 日志的级别是整个进程共用的，改回来
            LoggingSystem.get(GradeTest.class.getClassLoader()).setLogLevel(LoggingSystem.ROOT_LOGGER_NAME, LogLevel.OFF);
        }
        return printed.toString(StandardCharsets.UTF_8);
    }

    private static void refusesToStart(String name, String value, String property) {
        List<String> args = arguments();
        args.removeIf(arg -> arg.startsWith("--" + name + "="));
        if (value != null) args.add("--" + name + "=" + value);
        String how = value == null ? "没有设置 " + name
                : value.length() < 32 ? name + " 只有 " + value.length() + " 个字符"
                : name + " 中间有" + (value.contains("\n") ? "换行" : value.contains("，") ? "全角逗号" : "控制字符");
        String actual;
        boolean leaked = false;
        try {
            logOf(args, context -> { });
            actual = "服务正常启动了";
        } catch (RuntimeException e) {
            StringBuilder reasons = new StringBuilder();
            for (Throwable cause = e; cause != null; cause = cause.getCause()) {
                reasons.append(cause.getMessage()).append('\n');
            }
            for (Throwable log : e.getSuppressed()) reasons.append(log.getMessage());
            // 换行可能被转义，所以只找开头那一段
            leaked = value != null && reasons.toString().contains(value.substring(0, 31));
            boolean named = reasons.toString().contains(name)
                    || java.util.regex.Pattern.compile(property, java.util.regex.Pattern.CASE_INSENSITIVE)
                            .matcher(reasons).find();
            actual = named ? "" : "拒绝了，但原因里没有提到它：" + e.getMessage().lines().findFirst().orElse("");
        }
        Grade.check(actual.isEmpty(), how + "，应当拒绝启动",
                "启动失败，原因里写着 " + name + " 或对应的配置名", actual);
        Grade.check(!leaked, how + "，启动失败的原因会进日志，不能带上这个值",
                "只说哪里不对", "原因里有 " + name + " 的值");
    }

    private static List<String> arguments() {
        return new ArrayList<>(List.of(
                "--spring.datasource.url=" + DATABASE.url,
                "--spring.datasource.username=" + DATABASE.user,
                "--spring.datasource.password=" + DATABASE.password,
                "--IDP_ISSUER=" + IDP.issuer(),
                "--IDP_CLIENT_SECRET=" + IDP_SECRET,
                "--ENTERPRISE_BASE_URL=" + ENTERPRISE.url(),
                "--ENTERPRISE_API_KEY=" + API_KEY,
                "--WEBHOOK_SECRET=" + WEBHOOK_SECRET,
                "--server.address=127.0.0.1",
                "--server.port=0",
                "--logging.level.root=off",
                "--logging.level.com.mll.bridge=off",
                "--bridge.workers=false"));
    }

    private static String site(ConfigurableApplicationContext context) {
        return "http://127.0.0.1:" + context.getEnvironment().getProperty("local.server.port");
    }

    private static ConfigurableApplicationContext start(List<String> args) {
        return new SpringApplicationBuilder(BridgeApplication.class)
                .registerShutdownHook(false)
                .run(args.toArray(String[]::new));
    }

    @Test
    @DisplayName("没登录访问 /api 下的任何地址，都返回 401 和 JSON，不跳转")
    void apiNeedsLogin() {
        loggedIn("ada");
        for (String url : new String[] {"/api/me", "/api/approvals", "/api/anything"}) {
            refused("没登录 GET " + url, 401, "unauthorized",
                    browser().get(url, "Accept", "text/html"));
        }
        refused("GET /api//approvals", 400, "invalid_request", browser().get("/api//approvals"));
        status("首页不登录也能看", 200, browser().get("/"));
    }

    @Test
    @DisplayName("登录走授权码加 PKCE：带上 S256 的 code_challenge、state 和 nonce；登录后换一个新会话，回到首页，/api/me 说出是谁、能不能审批")
    void login() {
        JudgeBrowser browser = browser();
        HttpResponse<String> first = browser.get("/oauth2/authorization/company");
        String target = JudgeBrowser.location(first);
        Grade.check(target.startsWith(IDP.issuer() + "/authorize"),
                "打开 /oauth2/authorization/company，应当被带到身份提供方登录",
                "跳转到 " + IDP.issuer() + "/authorize?…", shown(first));
        Grade.check(target.contains("code_challenge_method=S256") && target.contains("code_challenge="),
                "去授权端点时要带上 PKCE。身份提供方不接受没有 code_challenge 的请求",
                "有 code_challenge，code_challenge_method 是 S256",
                "参数有：" + target.replaceAll("^[^?]*\\?", "").replaceAll("=[^&]*", ""));
        Grade.check(target.contains("state=") && target.contains("nonce="),
                "去授权端点时要带上 state 和 nonce", "两个都有",
                "参数有：" + target.replaceAll("^[^?]*\\?", "").replaceAll("=[^&]*", ""));
        // 首页的脚本先问 /api/me，得到 401，用户才点登录
        JudgeBrowser visitor = browser();
        visitor.get("/api/me");
        String[] before = {""};
        HttpResponse<String> back = login(visitor, "ada", url -> {
            before[0] = visitor.cookies.toString();
            return url;
        });
        Grade.check(!before[0].equals(visitor.cookies.toString()),
                "登录成功以后，会话的编号应当换掉。不换的话，别人先把自己的编号塞给你，等你登录，他也就登录了",
                "Cookie 里是一个新的编号", "还是登录以前的那个");
        String home = JudgeBrowser.location(back).replace("http://127.0.0.1:" + port, "");
        Grade.check(home.equals("/") || home.equals("/index.html"),
                "先访问 /api/me 得到 401，再登录，成功以后应当回到首页", "跳转到 /", shown(back));
        for (String user : new String[] {"ada", "bob"}) {
            JsonNode me = json(loggedIn(user).get("/api/me"));
            Grade.equal(user + " 登录后，GET /api/me 里的 approver 不对。角色在 ID Token 的 roles 里",
                    user.equals("bob"), me.path("approver").asBoolean());
        }
    }

    @Test
    @DisplayName("回调里的 state 和发起登录时的不一样，登录失败，也不去换令牌")
    void state() {
        loggedIn("ada");
        int before = IDP.tokenRequests.get();
        JudgeBrowser browser = browser();
        HttpResponse<String> last = login(browser, "ada", url -> url.replaceAll("state=[^&]*", "state=made-up"));
        Grade.equal("把回调地址里的 state 换掉", "没有登录", whoami(browser));
        Grade.equal("state 不对时，请求令牌端点的次数", 0, IDP.tokenRequests.get() - before);
        refused("state 不对时的回答", 401, "login_failed", last);
    }

    @Test
    @DisplayName("回调地址里的参数编码坏了，返回 4xx 和 JSON，服务照常")
    void malformedCallback() {
        for (String query : new String[] {"code=%zz&state=%", "code=%C0%AF", "", "error=access_denied&state=%E4"}) {
            String url = "/login/oauth2/code/company?" + query;
            HttpResponse<String> response = raw("GET", url, null);
            Grade.check(response.statusCode() / 100 == 4
                            && !json(response).path("error").path("code").asText().isEmpty(),
                    "GET " + url, "4xx，内容是 {\"error\":{…}}", shown(response));
        }
        loggedIn("ada");
    }

    /** 地址原样发出去，不让 URI 类先挑出编码不对的。 */
    private HttpResponse<String> raw(String method, String url, BodyPublisher body, String... headers) {
        if (url.contains("%z") || url.endsWith("%")) return socket(url);
        HttpRequest.Builder request = HttpRequest
                .newBuilder(URI.create("http://127.0.0.1:" + port + url))
                .timeout(Duration.ofSeconds(10))
                .method(method, body == null ? BodyPublishers.noBody() : body);
        if (headers.length > 0) request.headers(headers);
        try {
            return HTTP.send(request.build(), BodyHandlers.ofString());
        } catch (IOException e) {
            throw Grade.failure(method + " " + url + " 没有得到回答", "一个 HTTP 响应", "连接断开了：" + e.getMessage());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }

    private HttpResponse<String> socket(String url) {
        try (var socket = new java.net.Socket("127.0.0.1", port)) {
            socket.setSoTimeout(10_000);
            socket.getOutputStream().write(("GET " + url
                    + " HTTP/1.1\r\nHost: 127.0.0.1:" + port + "\r\nConnection: close\r\n\r\n")
                    .getBytes(StandardCharsets.US_ASCII));
            String text = new String(socket.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
            Grade.check(text.startsWith("HTTP/1.1 "), "GET " + url + " 没有得到回答",
                    "一个 HTTP 响应", "连接断开了");
            int split = text.indexOf("\r\n\r\n");
            String body = text.substring(split + 4);
            int open = body.indexOf('{');
            int close = body.lastIndexOf('}');
            return new RawResponse(Integer.parseInt(text.substring(9, 12)),
                    open < 0 || close < open ? body : body.substring(open, close + 1));
        } catch (IOException e) {
            throw Grade.failure("GET " + url + " 没有得到回答", "一个 HTTP 响应", "连接断开了：" + e.getMessage());
        }
    }

    private record RawResponse(int statusCode, String body) implements HttpResponse<String> {
        @Override
        public HttpRequest request() {
            return null;
        }

        @Override
        public java.util.Optional<HttpResponse<String>> previousResponse() {
            return java.util.Optional.empty();
        }

        @Override
        public java.net.http.HttpHeaders headers() {
            return java.net.http.HttpHeaders.of(java.util.Map.of(), (a, b) -> true);
        }

        @Override
        public java.util.Optional<javax.net.ssl.SSLSession> sslSession() {
            return java.util.Optional.empty();
        }

        @Override
        public URI uri() {
            return null;
        }

        @Override
        public HttpClient.Version version() {
            return HttpClient.Version.HTTP_1_1;
        }
    }

    @Test
    @DisplayName("ID Token 的签名、签发方、受众、有效期或 nonce 有一样不对，就不能登录")
    void tamperedIdToken() {
        loggedIn("ada");
        for (Tamper tamper : Tamper.values()) {
            if (tamper == Tamper.NONE) continue;
            IDP.tamper = tamper;
            JudgeBrowser browser = browser();
            login(browser, "ada", url -> url);
            String what = switch (tamper) {
                case SIGNATURE -> "ID Token 是用另一把私钥签名的";
                case ISSUER -> "ID Token 的 iss 是另一家身份提供方";
                case AUDIENCE -> "ID Token 是签发给另一个应用的";
                case EXPIRED -> "ID Token 10 分钟前就过期了";
                default -> "ID Token 的 nonce 属于另一次登录";
            };
            Grade.equal(what, "没有登录", whoami(browser));
        }
    }

    @Test
    @DisplayName("写操作要带 CSRF 令牌；退出以后，原来的会话不能再用")
    void csrfAndLogout() {
        JudgeBrowser browser = loggedIn("ada");
        refused("登录后不带 CSRF 令牌 POST /api/approvals", 403, "forbidden",
                browser.send("POST", "/api/approvals", draft("WO-1001", "事由"),
                        "Content-Type", "application/json", "Idempotency-Key", "k1"));
        refused("登录后不带 CSRF 令牌 POST /logout", 403, "forbidden", browser.post("/logout"));
        JudgeBrowser stolen = browser();
        stolen.cookies.putAll(browser.cookies);
        Grade.equal("复制一份会话 Cookie，退出之前", "ada", whoami(stolen));
        HttpResponse<String> out = post(browser, "/logout", "");
        Grade.check(out.statusCode() / 100 == 2 || out.statusCode() / 100 == 3,
                "带上 CSRF 令牌 POST /logout", "退出成功", shown(out));
        Grade.equal("退出以后，拿原来的会话 Cookie 再来", "没有登录", whoami(stolen));
    }

    // ---- 第 2 步 ----

    @Test
    @DisplayName("同一个 Idempotency-Key 提交同样的内容，得到原来那张申请单；内容不同返回 409")
    void idempotentCreate() throws Exception {
        JudgeBrowser ada = loggedIn("ada");
        HttpResponse<String> first = submit(ada, "key-1", draft("WO-1001", "上海住宿超标复核"));
        status("第一次提交", 201, first);
        JsonNode created = json(first);
        Grade.equal("新申请的 status", "pending", created.path("status").asText());
        Grade.equal("新申请的 applicant 应当是登录的人", "ada", created.path("applicant").asText());
        HttpResponse<String> again = submit(ada, "key-1", draft("WO-1001", "上海住宿超标复核"));
        status("同一个键、同样的内容再提交一次", 200, again);
        Grade.equal("同一个键、同样的内容，应当返回原来那张", created, json(again));
        refused("同一个键，事由换了", 409, "idempotency_conflict",
                submit(ada, "key-1", draft("WO-1001", "北京住宿超标复核")));

        List<CompletableFuture<HttpResponse<String>>> racing = new ArrayList<>();
        for (int i = 0; i < 6; i++) {
            racing.add(async(() -> submit(ada, "key-2", draft("WO-1002", "机票改签"))));
        }
        int fresh = 0;
        for (var one : racing) {
            HttpResponse<String> response = one.get();
            Grade.check(response.statusCode() == 201 || response.statusCode() == 200,
                    "6 个请求同时用同一个键提交同样的内容", "一个 201，其余 200", shown(response));
            if (response.statusCode() == 201) fresh++;
        }
        Grade.equal("6 个请求同时用同一个键提交，返回 201 的个数", 1, fresh);
        Grade.equal("两个键一共应当有几张申请单", 2, count("approvals"));
    }

    @Test
    @DisplayName("页面上连点两下「提交申请」，两次用同一个 Idempotency-Key，只留下一张申请单；改了内容再提交，才是新的一张")
    void doubleClick() throws Exception {
        JudgeBrowser ada = person("ada");
        Process page = new ProcessBuilder("node", java.nio.file.Path.of(System.getenv("MLL_JUDGE_TESTS"), "page.mjs").toString())
                .redirectError(ProcessBuilder.Redirect.INHERIT).start();
        try (var input = page.getOutputStream()) {
            input.write(ada.get("/").body().getBytes(StandardCharsets.UTF_8));
        }
        JsonNode keys = JSON.readTree(page.getInputStream());
        for (JsonNode key : keys.path("clicks")) {
            HttpResponse<String> response = submit(ada, key.asText(), draft("WO-1001", "上海住宿超标复核"));
            Grade.check(response.statusCode() / 100 == 2, "页面上点了一下提交", "提交成功", shown(response));
        }
        Grade.equal("在首页隔 60 毫秒点两下「提交申请」，一共留下几张申请单", 1, count("approvals"));
        status("改了事由再提交", 201, submit(ada, keys.path("changed").asText(), draft("WO-1001", "北京住宿超标复核")));
        Grade.equal("改了内容再提交以后，一共有几张申请单", 2, count("approvals"));
    }

    @Test
    @DisplayName("幂等键按申请人区分，两个人用了同一个键互不影响")
    void keysAreScoped() {
        String mine = json(submit(loggedIn("ada"), "same-key", draft("WO-1001", "住宿"))).path("id").asText();
        HttpResponse<String> other = submit(loggedIn("dan"), "same-key", draft("WO-2001", "机票"));
        status("dan 用了和 ada 一样的键，内容不同", 201, other);
        Grade.check(!json(other).path("id").asText().equals(mine),
                "dan 应当得到自己的申请单", "和 ada 的编号不同", "编号一样");
        Grade.equal("dan 的申请单上，applicant", "dan", json(other).path("applicant").asText());
    }

    @Test
    @DisplayName("内容不对返回 400：不是 JSON、缺字段、类型不对、缺 Idempotency-Key；合法的内容原样保存")
    void validatesDraft() {
        JudgeBrowser ada = loggedIn("ada");
        String title = "C:\\new\\\"发票\" 𝒜 🧾 /\\u0041";
        HttpResponse<String> created = submit(ada, "k0", draft("WO-1001", title));
        status("事由里有反斜杠、引号和 emoji", 201, created);
        Grade.equal("事由应当原样保存", title,
                approval(ada, json(created).path("id").asText()).path("title").asText());

        refused("请求体是 garbage", 400, "invalid_json", submit(ada, "k1", "garbage"));
        refused("JSON 少了右括号", 400, "invalid_json", submit(ada, "k2", "{\"ticketId\":\"WO-1\""));
        refused("没有 title", 400, "invalid_request", submit(ada, "k3", "{\"ticketId\":\"WO-1\"}"));
        refused("title 里有 NUL 字符", 400, "invalid_request",
                submit(ada, "k4", "{\"ticketId\":\"WO-1\",\"title\":\"a\\u0000b\"}"));
        for (String loose : new String[] {"{\"ticketId\":1,\"title\":\"事由\"}", "{\"ticketId\":\"WO-1\",\"title\":true}"}) {
            refused("请求体是 " + loose, 400, "invalid_json", submit(ada, "k5", loose));
        }
        refused("没有 Idempotency-Key", 400, "invalid_request",
                post(ada, "/api/approvals", draft("WO-1", "事由")));
        refused("决定写成了数字 0", 400, "invalid_json",
                post(person("bob"), "/api/approvals/" + json(created).path("id").asText() + "/decision",
                        "{\"decision\":0}"));
    }

    @Test
    @DisplayName("申请单只有申请人和批准人看得到，别人得到的回答和不存在时一样")
    void visibility() {
        JudgeBrowser ada = loggedIn("ada");
        JudgeBrowser dan = loggedIn("dan");
        JudgeBrowser bob = loggedIn("bob");
        String id = submitted(ada);
        status("ada 看自己的申请", 200, ada.get("/api/approvals/" + id));
        status("批准人 bob 看 ada 的申请", 200, bob.get("/api/approvals/" + id));
        HttpResponse<String> missing = dan.get("/api/approvals/none");
        refused("dan 看一张不存在的申请", 404, "not_found", missing);
        HttpResponse<String> other = dan.get("/api/approvals/" + id);
        status("dan 看 ada 的申请", 404, other);
        Grade.equal("dan 看 ada 的申请，内容应当和不存在时一样", missing.body(), other.body());
        refused("不是批准人的 dan 去批准 ada 的申请", 404, "not_found", decide(dan, id, "APPROVED"));
        Grade.equal("dan 的列表里有几张", 0, json(dan.get("/api/approvals")).size());
        Grade.equal("ada 的列表里有几张", 1, json(ada.get("/api/approvals")).size());
        Grade.equal("bob 的列表里有几张", 1, json(bob.get("/api/approvals")).size());
    }

    @Test
    @DisplayName("申请人不能处理自己的申请，有批准人角色也不行；批准人能批准，也能拒绝")
    void noSelfApproval() throws Exception {
        JudgeBrowser ada = loggedIn("ada");
        JudgeBrowser bob = loggedIn("bob");
        String own = submitted(bob);
        refused("批准人 bob 批准自己的申请", 403, "self_approval", decide(bob, own, "APPROVED"));
        Grade.equal("bob 的申请应当还在等待", "pending", approval(bob, own).path("status").asText());
        String first = submitted(ada);
        refused("ada 批准自己的申请", 403, "self_approval", decide(ada, first, "APPROVED"));
        refused("没登录的人去批准", 401, "unauthorized",
                browser().send("POST", "/api/approvals/" + first + "/decision",
                        "{\"decision\":\"APPROVED\"}", "Content-Type", "application/json"));
        Grade.equal("到这里为止，待发送的事件", 0, count("outbox"));

        HttpResponse<String> yes = decide(bob, first, "APPROVED");
        status("bob 批准 ada 的申请", 200, yes);
        Grade.equal("批准以后的 status", "approved", json(yes).path("status").asText());
        Grade.equal("批准以后的 decidedBy", "bob", json(yes).path("decidedBy").asText());
        JudgeBrowser carol = loggedIn("carol");
        refused("carol 再去批准 bob 已经批准的申请", 409, "approval_state_conflict",
                decide(carol, first, "APPROVED"));
        String second = submitted(ada);
        HttpResponse<String> no = decide(bob, second, "REJECTED");
        status("bob 拒绝 ada 的另一张申请", 200, no);
        Grade.equal("拒绝以后的 status", "rejected", json(no).path("status").asText());
        refused("carol 再去批准已经拒绝的申请", 409, "approval_state_conflict",
                decide(carol, second, "APPROVED"));
    }

    @Test
    @DisplayName("两个批准人同时处理同一张申请，连的是同一个实例还是两个实例都一样：只有一个成功，另一个得到 409，只产生一个待发送的事件")
    void concurrentDecisions() throws Exception {
        JudgeBrowser bob = person("bob");
        JudgeBrowser carol = person("carol");
        for (int i = 0; i < 2; i++) {
            String id = submitted(person("ada"));
            // 锁住这一行，两个请求都读到「等待」以后才放开，窗口就撑开了
            var both = holding(id, () -> {
                var one = async(() -> decide(bob, id, "APPROVED"));
                var two = async(() -> decide(carol, id, "REJECTED"));
                for (int wait = 0; wait < 60 && waitingForLock() < 2; wait++) Thread.sleep(50);
                return List.of(one, two);
            });
            List<HttpResponse<String>> answers = List.of(both.get(0).get(), both.get(1).get());
            long won = answers.stream().filter(one -> one.statusCode() == 200).count();
            Grade.check(won == 1, "bob 批准的同时 carol 拒绝，应当只有一个成功", "一个 200，一个 409",
                    shown(answers.get(0)) + "；" + shown(answers.get(1)));
            for (var one : answers) {
                if (one.statusCode() != 200) refused("没抢到的那个", 409, "approval_state_conflict", one);
            }
            Grade.equal("这张申请产生的待发送事件", "1",
                    read("select count(*) from outbox where approval_id = ?", id));
            Grade.equal("审计里这张申请的决定有几条", "1", read("select count(*) from audit"
                    + " where approval_id = ? and action in ('approval.approved', 'approval.rejected')", id));
        }

        // 判题自己的连接扮演另一个实例：等 bob 的请求停在锁上，再写下 carol 的决定
        String id = submitted(person("ada"));
        int before = count("outbox");
        var late = holding(id, () -> {
            var one = async(() -> decide(bob, id, "APPROVED"));
            for (int wait = 0; wait < 60 && waitingForLock() < 1; wait++) Thread.sleep(50);
            execute("update approvals set status = 'rejected', decided_by = 'carol', decided_at = now(),"
                    + " sync_status = 'pending' where id = '" + id + "'");
            return one;
        });
        refused("carol 在另一个实例上先拒绝了，bob 的批准晚了一步。进程里的锁管不到另一个实例",
                409, "approval_state_conflict", late.get());
        Grade.equal("bob 没抢到，不该多出待发送的事件", before, count("outbox"));
    }

    @Test
    @DisplayName("同一个人重复提交同一个决定，返回原来的结果，不再产生事件")
    void repeatedDecision() throws Exception {
        JudgeBrowser bob = loggedIn("bob");
        String id = submitted(loggedIn("ada"));
        JsonNode first = json(decide(bob, id, "APPROVED"));
        HttpResponse<String> again = decide(bob, id, "APPROVED");
        status("bob 没收到回答，又批准了一次", 200, again);
        Grade.equal("第二次的回答应当和第一次一样", first, json(again));
        Grade.equal("待发送的事件", 1, count("outbox"));
        refused("bob 又想改成拒绝", 409, "approval_state_conflict", decide(bob, id, "REJECTED"));
    }

    @Test
    @DisplayName("过了期限不能再处理，返回 410；后台清理时改成 expired，只改到期的")
    void expiry() throws Exception {
        JudgeBrowser ada = loggedIn("ada");
        JudgeBrowser bob = loggedIn("bob");
        String old = submitted(ada);
        String settled = submitted(ada);
        status("期限以内批准", 200, decide(bob, settled, "APPROVED"));
        CLOCK.advance(Duration.ofHours(47));
        String fresh = submitted(ada);
        Grade.equal("过了 47 小时，清理了几张", 0, approvals.expireOverdue());
        CLOCK.advance(Duration.ofHours(1).plusSeconds(1));
        refused("过了 48 小时再批准，这时后台还没清理", 410, "approval_expired", decide(bob, old, "APPROVED"));
        Grade.equal("过了 48 小时，清理了几张", 1, approvals.expireOverdue());
        Grade.equal("过期以后的 status", "expired", approval(ada, old).path("status").asText());
        Grade.equal("没到期的那张", "pending", approval(ada, fresh).path("status").asText());
        Grade.equal("已经批准的那张", "approved", approval(ada, settled).path("status").asText());
        refused("清理以后再批准", 410, "approval_expired", decide(bob, old, "APPROVED"));
        Grade.equal("审计里过期的记录，操作人是 system", "system",
                read("select actor from audit where approval_id = ? and action = 'approval.expired'", old));
    }

    @Test
    @DisplayName("状态、待发送的事件和审计要么一起写入，要么都不写，提交和过期也是这样")
    void atomicDecision() throws Exception {
        JudgeBrowser ada = loggedIn("ada");
        JudgeBrowser bob = loggedIn("bob");
        String id = submitted(ada);
        for (String table : new String[] {"outbox", "audit"}) {
            refusingInserts(table, () -> {
                status("批准时 " + table + " 表写不进去", 500, decide(bob, id, "APPROVED"));
                return null;
            });
            Grade.equal(table + " 写不进去，申请单却改了状态", "pending", approval(ada, id).path("status").asText());
            Grade.equal(table + " 写不进去，却留下了待发送的事件", 0, count("outbox"));
            Grade.equal(table + " 写不进去，审计里却有这次决定", "0",
                    read("select count(*) from audit where action = 'approval.approved'"));
        }
        status("恢复以后再批准一次", 200, decide(bob, id, "APPROVED"));
        Grade.equal("恢复以后待发送的事件", 1, count("outbox"));

        refusingInserts("audit", () -> {
            status("提交申请时 audit 表写不进去", 500, submit(ada, "k-audit", draft("WO-1002", "机票改签")));
            return null;
        });
        Grade.equal("提交时审计写不进去，不该留下申请单。现在一共有几张", 1, count("approvals"));
        String old = submitted(ada);
        CLOCK.advance(Duration.ofHours(49));
        refusingInserts("audit", () -> {
            try {
                approvals.expireOverdue();
            } catch (RuntimeException expected) {
                // 应当失败
            }
            return null;
        });
        Grade.equal("清理过期时审计写不进去，申请单却改了状态", "pending", approval(ada, old).path("status").asText());
    }

    @Test
    @DisplayName("审计记下谁在什么时候做了什么，只有看得到申请单的人能查")
    void audit() {
        JudgeBrowser ada = loggedIn("ada");
        String id = submitted(ada);
        Instant before = CLOCK.instant().minusSeconds(60);
        post(loggedIn("bob"), "/api/approvals/" + id + "/decision",
                "{\"decision\":\"REJECTED\",\"reason\":\"没有发票\"}", "X-Request-Id", "judge-request");
        HttpResponse<String> response = ada.get("/api/approvals/" + id + "/audit");
        status("ada 查自己申请单的审计", 200, response);
        List<String> found = new ArrayList<>();
        for (JsonNode entry : json(response)) {
            found.add(entry.path("actor").asText() + " " + entry.path("action").asText());
        }
        Grade.equal("审计的内容和顺序", List.of("ada approval.created", "bob approval.rejected"), found);
        JsonNode last = json(response).path(1);
        Grade.equal("拒绝的理由", "没有发票", last.path("detail").asText());
        Grade.equal("审计里的 requestId 应当是那次请求的编号", "judge-request", last.path("requestId").asText());
        Instant at = Instant.parse(last.path("at").asText("1970-01-01T00:00:00Z"));
        Grade.check(at.isAfter(before) && at.isBefore(CLOCK.instant().plusSeconds(60)),
                "审计的时间应当来自注入的 Clock", "大约 " + CLOCK.instant(), at.toString());
        refused("dan 查 ada 申请单的审计", 404, "not_found",
                loggedIn("dan").get("/api/approvals/" + id + "/audit"));
    }

    // ---- 第 3 步 ----

    /** 发到没有可发的为止，最多 20 次。 */
    private int dispatchAll() {
        int sent = 0;
        while (sent < 20 && dispatcher.dispatchNext()) sent++;
        return sent;
    }

    @Test
    @DisplayName("处理过的申请会登记到企业系统，带着密钥和决定；收到回答后记下企业单号")
    void registers() {
        String id = approved();
        Grade.equal("发送了几个事件", 1, dispatchAll());
        Grade.equal("企业系统收到几次调用", 1, ENTERPRISE.calls.size());
        var call = ENTERPRISE.calls.getFirst();
        Grade.equal("调用时带的 Authorization", "Bearer 加上 ENTERPRISE_API_KEY",
                call.authorization().equals("Bearer " + API_KEY) ? "Bearer 加上 ENTERPRISE_API_KEY" : call.authorization());
        Grade.equal("请求体里的 approvalId", id, call.body().path("approvalId").asText());
        Grade.equal("请求体里的 ticketId", "WO-1001", call.body().path("ticketId").asText());
        Grade.equal("请求体里的 decision", "APPROVED", call.body().path("decision").asText());
        JsonNode after = approval(person("ada"), id);
        Grade.equal("登记以后的 syncStatus", "accepted", after.path("syncStatus").asText());
        Grade.check(after.path("externalId").asText().startsWith("INC-"),
                "登记以后的 externalId", "企业系统给的单号，如 INC-123", after.path("externalId").toString());
    }

    @Test
    @DisplayName("密钥末尾多了换行也照样登记；登记成功或失败，日志里都不出现密钥")
    void keepsSecretsOutOfLogs() {
        CLOCK.set(Duration.ZERO);
        String id = approved();
        List<String> args = arguments();
        args.removeIf(arg -> arg.startsWith("--bridge.workers") || arg.startsWith("--ENTERPRISE_API_KEY="));
        args.addAll(List.of("--bridge.workers=true", "--ENTERPRISE_API_KEY=" + API_KEY + "\n"));
        ENTERPRISE.mode = Mode.ERROR;
        String log = logOf(args, context -> {
            try {
                Grade.eventually(Duration.ofSeconds(10), "ENTERPRISE_API_KEY 末尾多了一个换行，后台应当照样去登记",
                        "企业系统收到调用", () -> ENTERPRISE.calls.isEmpty() ? "没有收到" : "收到了", "收到了"::equals);
                ENTERPRISE.mode = Mode.OK;
                Grade.eventually(Duration.ofSeconds(10), "企业系统先返回一次 500，再恢复，应当登记成功",
                        "syncStatus 是 accepted", () -> syncStatus(id), "accepted"::equals);
            } catch (RuntimeException e) {
                throw e;
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        });
        String sent = ENTERPRISE.calls.getFirst().authorization();
        Grade.equal("末尾的换行去掉以后，调用时带的 Authorization", "Bearer 加上 ENTERPRISE_API_KEY",
                sent.equals("Bearer " + API_KEY) ? "Bearer 加上 ENTERPRISE_API_KEY" : "别的内容");
        noSecrets("登记失败一次、成功一次，日志", log);
    }

    private static String told(Mode mode) {
        return switch (mode) {
            case OK -> "正常登记";
            case DOWN -> "返回 503";
            case BUSY -> "返回 429";
            case SLOW -> "返回 408";
            case LOCKED -> "返回 401";
            case FORBIDDEN -> "返回 403";
            case GATEWAY -> "返回 502";
            case LATE -> "返回 504";
            case ERROR -> "返回 500";
            case REFUSE -> "返回 422";
            case HANG -> "收下请求，一直不回答";
            case DRIP -> "发完响应头，内容发到一半停住";
            case CUT -> "不回答就断开连接";
            case GARBAGE -> "返回 200 却是一段 HTML";
            case EMPTY -> "返回 201，内容是 {}";
        };
    }

    private String syncStatus(String id) {
        return approval(person("ada"), id).path("syncStatus").asText();
    }

    @Test
    @DisplayName("企业系统断开或返回 5xx、429、408 时重试：每次带同一个 Idempotency-Key，间隔 1 倍、2 倍地加长")
    void retries() {
        for (Mode trouble : new Mode[] {Mode.DOWN, Mode.CUT, Mode.GARBAGE, Mode.BUSY, Mode.SLOW}) {
            CLOCK.advance(Duration.ofHours(1));
            breaker.succeeded();
            ENTERPRISE.reset();
            String id = approved();
            ENTERPRISE.mode = trouble;
            String how = "企业系统" + told(trouble);
            dispatchAll();
            Grade.equal(how + "，马上连着调用 dispatchNext，一共调用了几次", 1, ENTERPRISE.calls.size());
            CLOCK.advance(Duration.ofMillis(900));
            dispatchAll();
            Grade.equal(how + "，不到 1 秒又重试了。一共调用了几次", 1, ENTERPRISE.calls.size());
            CLOCK.advance(Duration.ofMillis(700));
            dispatchAll();
            Grade.equal(how + "，1.6 秒以后应当重试过一次。一共调用了几次", 2, ENTERPRISE.calls.size());
            CLOCK.advance(Duration.ofMillis(1700));
            dispatchAll();
            Grade.equal("第二次重试应当比第一次多等一倍，至少 2 秒。1.7 秒时一共调用了几次", 2, ENTERPRISE.calls.size());
            CLOCK.advance(Duration.ofMillis(1500));
            ENTERPRISE.mode = Mode.OK;
            dispatchAll();
            Grade.equal("3.2 秒以后应当重试过两次。一共调用了几次", 3, ENTERPRISE.calls.size());
            long keys = ENTERPRISE.calls.stream().map(JudgeEnterprise.Call::key).distinct().count();
            Grade.equal("三次调用用了几个不同的 Idempotency-Key", 1L, keys);
            Grade.check(!"null".equals(ENTERPRISE.calls.getFirst().key()), "调用时要带 Idempotency-Key",
                    "有这个请求头", "没有带");
            Grade.equal("第三次成功以后的 syncStatus", "accepted", syncStatus(id));
        }
    }

    @Test
    @DisplayName("对方处理了却没办成，满 4 次进死信；连不上、超时、503 这类不计次数；422 直接进死信，也不算对方停机")
    void deadLetters() throws Exception {
        String id = approved();
        Mode[] troubles = {Mode.ERROR, Mode.GARBAGE, Mode.EMPTY,
            Mode.DOWN, Mode.CUT, Mode.HANG, Mode.BUSY, Mode.SLOW, Mode.GATEWAY, Mode.LATE, Mode.LOCKED, Mode.FORBIDDEN};
        for (int i = 0; i < troubles.length; i++) {
            ENTERPRISE.calls.clear();
            ENTERPRISE.mode = troubles[i];
            dispatchAll();
            Grade.equal("第 " + (i + 1) + " 次发送，一共调用了几次", 1, ENTERPRISE.calls.size());
            Grade.equal("计次数的只有前 3 次：500、一段 HTML、{}。第 " + (i + 1) + " 次企业系统"
                    + told(troubles[i]) + "，以后的 syncStatus", "pending", syncStatus(id));
            // 别的申请单这时登记成功了，所以熔断器没有断开
            breaker.succeeded();
            CLOCK.advance(Duration.ofMinutes(2));
        }
        ENTERPRISE.mode = Mode.ERROR;
        dispatchAll();
        Grade.equal("又返回一次 500，计满 4 次以后，发件箱里这一行的状态", "dead_letter",
                read("select status from outbox where approval_id = ?", id));
        JsonNode failed = approval(person("ada"), id);
        Grade.equal("进了死信以后的 syncStatus", "failed", failed.path("syncStatus").asText());
        Grade.equal("没能同步，不影响已经做出的决定。status", "approved", failed.path("status").asText());

        breaker.succeeded();
        ENTERPRISE.reset();
        ENTERPRISE.mode = Mode.REFUSE;
        for (int i = 0; i < 3; i++) approved();
        for (int i = 0; i < 3; i++) {
            dispatchAll();
            CLOCK.advance(Duration.ofSeconds(1));
        }
        Grade.equal("三张单都返回 422，一共调用了几次", 3, ENTERPRISE.calls.size());
        Grade.equal("返回 422 以后，进死信的一共有几张，连前面那张", "4",
                read("select count(*) from outbox where status = 'dead_letter'"));
        ENTERPRISE.mode = Mode.OK;
        String next = approved();
        dispatchAll();
        Grade.equal("422 是对方好好地拒绝，不是停机，下一张应当马上能登记。syncStatus", "accepted", syncStatus(next));
    }

    @Test
    @DisplayName("领走以后进程退出、没有结局，也计一次，满 4 次不再发送，进死信；自己的代码抛异常也一样；都不影响别的单")
    void crashes() throws Exception {
        Duration lease = Duration.ofSeconds(32);
        String survivor = approved();
        for (int i = 0; i < 3; i++) {
            claim("第 " + (i + 1) + " 次领取", lease);
            CLOCK.advance(Duration.ofSeconds(33));
        }
        dispatchAll();
        Grade.equal("领走 3 次都没有结局，第 4 次还应当发送。syncStatus", "accepted", syncStatus(survivor));

        ENTERPRISE.reset();
        String killer = approved();
        for (int i = 0; i < 4; i++) {
            claim("第 " + (i + 1) + " 次领取", lease);
            CLOCK.advance(Duration.ofSeconds(33));
        }
        String next = approved();
        dispatchAll();
        Grade.equal("领走 4 次都没有结局，每次都让进程退出的多半就是它。syncStatus", "failed", syncStatus(killer));
        Grade.equal("后面那张照常登记，一共调用了几次", 1, ENTERPRISE.calls.size());
        Grade.equal("后面那张的 syncStatus", "accepted", syncStatus(next));
        Grade.equal("审计里要看得到它被放弃了", "1", read(
                "select count(*) from audit where approval_id = ? and action = 'sync.failed'", killer));

        String faulty = approved();
        // 事件编号里有换行，放不进请求头，发送时会抛 IllegalArgumentException
        execute("update outbox set event_id = E'evt\n' || event_id where approval_id = '" + faulty + "'");
        for (int i = 0; i < 7; i++) {
            // 当成没有回答、不计次数的写法也可以，那就等到 24 小时以后
            if (i == 6) CLOCK.advance(Duration.ofHours(25));
            try {
                dispatchAll();
            } catch (RuntimeException ours) {
                // 抛出来也可以，要看的是它有没有归宿
            }
            breaker.succeeded();
            CLOCK.advance(Duration.ofMinutes(2));
        }
        String fate = syncStatus(faulty);
        Grade.check(fate.equals("failed") || fate.equals("accepted"),
                "发送这一张时代码总是抛异常，别的单正常。试了 6 次，又过了 25 小时以后的 syncStatus", "failed", fate);
    }

    @Test
    @DisplayName("返回 401、403 时不计次数，间隔从 10 秒开始加倍，最长 10 分钟；健康检查和审计里看得到，对方恢复以后自动补发")
    void keyRejected() throws Exception {
        List<String> ids = new ArrayList<>();
        for (int i = 0; i < 3; i++) ids.add(approved());
        Grade.equal("一切正常时 /healthz 里的 enterprise", "ok", enterpriseHealth());
        ENTERPRISE.mode = Mode.LOCKED;
        int calls = watch(120, Duration.ofSeconds(5), 8);
        Grade.check(calls <= 8, "企业系统返回 401，每 5 秒看一次，10 分钟里一共调用了几次",
                "最多 8 次：0、10、30、70、150、310 秒各一次，前后差一点不要紧", counted(calls, 8));
        Grade.equal("返回 401 时 /healthz 里的 enterprise", "key_rejected", enterpriseHealth());

        CLOCK.advance(Duration.ofMinutes(10));
        ENTERPRISE.calls.clear();
        ENTERPRISE.mode = Mode.FORBIDDEN;
        calls = watch(240, Duration.ofSeconds(30), 14);
        Grade.check(calls >= 8 && calls <= 14, "接着返回 403，又过了 2 小时，间隔应当停在 10 分钟，不再加长。调用了几次",
                "8～14 次", counted(calls, 14));
        for (String id : ids) Grade.equal("密钥的问题不能算在单子头上。syncStatus", "pending", syncStatus(id));
        Grade.equal("审计里 sync.key_rejected 有几条。刚开始不认的时候记一条，不是每次都记", "1",
                read("select count(*) from audit where action = 'sync.key_rejected'"));

        ENTERPRISE.mode = Mode.OK;
        CLOCK.advance(Duration.ofMinutes(10).plusSeconds(1));
        dispatchAll();
        for (String id : ids) Grade.equal("对方恢复，过了 10 分钟以后的 syncStatus", "accepted", syncStatus(id));
        Grade.equal("对方恢复以后 /healthz 里的 enterprise", "ok", enterpriseHealth());
    }

    private String enterpriseHealth() {
        return json(browser().get("/healthz")).path("enterprise").asText();
    }

    /**
     * 每隔 step 发一轮，最多 looks 轮，返回企业系统一共被调用了几次。
     * 次数超过 limit 就停下：结论已经有了，接着发下去只是多出几千次请求。
     */
    private int watch(int looks, Duration step, int limit) {
        for (int i = 0; i < looks && ENTERPRISE.calls.size() <= limit; i++) {
            dispatchAll();
            CLOCK.advance(step);
        }
        return ENTERPRISE.calls.size();
    }

    private static String counted(int calls, int limit) {
        return calls > limit ? "已经 " + calls + " 次，超过 " + limit + " 次就没有再往下数" : calls + " 次";
    }

    @Test
    @DisplayName("429、503 带了 Retry-After 就整个停下，等够它说的时间，写成秒数或日期都认，最多 10 分钟；看不懂的当作没写")
    void retryAfter() {
        for (int i = 0; i < 3; i++) approved();
        record Case(Mode mode, String header, int shortOf, int enough) {}
        for (Case one : List.of(
                new Case(Mode.BUSY, "120", 115, 122),
                new Case(Mode.DOWN, "120", 115, 122),
                new Case(Mode.BUSY, "日期", 115, 125),
                new Case(Mode.BUSY, "86400", 590, 602))) {
            CLOCK.advance(Duration.ofMinutes(20));
            breaker.succeeded();
            ENTERPRISE.calls.clear();
            ENTERPRISE.mode = one.mode();
            ENTERPRISE.retryAfter = one.header().equals("日期")
                    ? java.time.format.DateTimeFormatter.RFC_1123_DATE_TIME.format(
                            CLOCK.instant().plusSeconds(120).atOffset(java.time.ZoneOffset.UTC))
                    : one.header();
            String how = "企业系统" + told(one.mode()) + "，Retry-After 是 " + ENTERPRISE.retryAfter;
            dispatchAll();
            Grade.equal(how + "，有 3 张单等着，马上连着调用 dispatchNext，一共调用了几次", 1, ENTERPRISE.calls.size());
            CLOCK.advance(Duration.ofSeconds(one.shortOf()));
            dispatchAll();
            Grade.equal(how + "，过了 " + one.shortOf() + " 秒，一共调用了几次", 1, ENTERPRISE.calls.size());
            CLOCK.advance(Duration.ofSeconds(one.enough() - one.shortOf()));
            dispatchAll();
            Grade.equal(how + "，过了 " + one.enough() + " 秒，应当再试一次。一共调用了几次", 2, ENTERPRISE.calls.size());
        }
        CLOCK.advance(Duration.ofMinutes(20));
        breaker.succeeded();
        ENTERPRISE.calls.clear();
        ENTERPRISE.mode = Mode.BUSY;
        ENTERPRISE.retryAfter = "soon";
        dispatchAll();
        Grade.equal("Retry-After 是看不懂的 soon，当作没写，连着失败 3 次才断开。一共调用了几次", 3, ENTERPRISE.calls.size());
    }

    @Test
    @DisplayName("一次调用从发出到读完响应有总时限，对方收了请求不回答、或者回答到一半停住，都会按时放弃")
    void timeouts() throws Exception {
        for (Mode slow : new Mode[] {Mode.HANG, Mode.DRIP}) {
            CLOCK.advance(Duration.ofHours(1));
            breaker.succeeded();
            ENTERPRISE.reset();
            String id = approved();
            ENTERPRISE.mode = slow;
            String how = slow == Mode.HANG ? "企业系统收下请求，一直不回答" : "企业系统发完响应头，内容发到一半停住";
            Grade.within(Duration.ofSeconds(5), how + "。时限是 500 毫秒，dispatchNext 却没有返回",
                    () -> dispatcher.dispatchNext());
            Grade.equal(how + "，放弃以后的 syncStatus", "pending",
                    approval(person("ada"), id).path("syncStatus").asText());
            ENTERPRISE.mode = Mode.OK;
            CLOCK.advance(Duration.ofMinutes(2));
            dispatchAll();
            Grade.equal(how + "，恢复以后重试的 syncStatus", "accepted",
                    approval(person("ada"), id).path("syncStatus").asText());
        }
    }

    @Test
    @DisplayName("等企业系统回答的时候，不占着数据库事务")
    void noTransactionWhileCalling() {
        approved();
        String[] seen = {"（没有调用）"};
        ENTERPRISE.whileWaiting = () -> {
            try {
                seen[0] = read("select count(*) from pg_stat_activity where state = 'idle in transaction'");
            } catch (SQLException e) {
                seen[0] = e.getMessage();
            }
        };
        dispatchAll();
        Grade.equal("企业系统收到请求、还没回答时，开着没提交的事务有几个", "0", seen[0]);
    }

    @Test
    @DisplayName("连着失败 3 次后熔断：断开的 10 秒里不领事件，也不调用；时间到了只探测一次，还是失败就再断开 10 秒")
    void circuitBreaker() throws Exception {
        for (int i = 0; i < 4; i++) approved();
        ENTERPRISE.mode = Mode.DOWN;
        dispatchAll();
        Grade.equal("4 个事件等着发送，企业系统返回 503。熔断以前一共调用了几次", 3, ENTERPRISE.calls.size());
        CLOCK.advance(Duration.ofSeconds(9));
        Grade.equal("断开后过了 9 秒，dispatchNext 返回", false, dispatcher.dispatchNext());
        Grade.equal("断开后过了 9 秒，一共调用了几次", 3, ENTERPRISE.calls.size());
        Grade.equal("断开期间不该领取。4 个事件一共被领了几次", "3", read("select sum(attempts) from outbox"));
        CLOCK.advance(Duration.ofSeconds(2));
        dispatchAll();
        Grade.equal("过了 11 秒，应当只探测一次。一共调用了几次", 4, ENTERPRISE.calls.size());
        CLOCK.advance(Duration.ofSeconds(9));
        dispatchAll();
        Grade.equal("探测失败以后又过了 9 秒，应当还断开着。一共调用了几次", 4, ENTERPRISE.calls.size());
        CLOCK.advance(Duration.ofSeconds(2));
        dispatchAll();
        Grade.equal("探测失败以后过了 11 秒，再探测一次。一共调用了几次", 5, ENTERPRISE.calls.size());
    }

    @Test
    @DisplayName("企业系统停机 20 分钟，没有一张单进死信；恢复以后先探测一张，其余的按批准的先后补发，每张只登记一次")
    void outage() throws Exception {
        List<String> ids = new ArrayList<>();
        for (int i = 0; i < 6; i++) ids.add(approved());
        // 停机时说什么的都有：不回答、网关返回 503、返回 500
        for (Mode trouble : new Mode[] {Mode.DOWN, Mode.CUT, Mode.ERROR, Mode.BUSY}) {
            ENTERPRISE.mode = trouble;
            // 返回 500 的时间最长：探测失败也计次数的话，每张单都够进死信了
            int looks = trouble == Mode.ERROR ? 28 : trouble == Mode.DOWN ? 5 : 4;
            if (watch(looks, Duration.ofSeconds(30), 3 + 40) > 3 + 40) break;
            Grade.equal("停机时企业系统" + told(trouble) + "，过了 " + looks * 30 + " 秒，进死信的有几张", "0",
                    read("select count(*) from outbox where status = 'dead_letter'"));
        }
        Grade.check(ENTERPRISE.calls.size() <= 3 + 40, "停机 20 分钟，每 30 秒看一次，断开以后每次最多探测一张",
                "最多 43 次调用", counted(ENTERPRISE.calls.size(), 3 + 40));

        ENTERPRISE.calls.clear();
        ENTERPRISE.mode = Mode.OK;
        CLOCK.advance(Duration.ofSeconds(30));
        dispatchAll();
        List<String> sent = ENTERPRISE.calls.stream()
                .map(call -> "第 " + (ids.indexOf(call.body().path("approvalId").asText()) + 1) + " 张").toList();
        Grade.equal("恢复以后，6 张单一共登记了几次", 6, sent.size());
        List<String> rest = sent.subList(1, sent.size());
        List<String> ordered = new ArrayList<>();
        for (int i = 1; i <= 6; i++) {
            if (!sent.getFirst().equals("第 " + i + " 张")) ordered.add("第 " + i + " 张");
        }
        Grade.equal("恢复以后先用" + sent.getFirst() + "探测，其余的应当按批准的先后补发", ordered, rest);
        for (String id : ids) Grade.equal("补发以后的 syncStatus", "accepted", syncStatus(id));
        Grade.equal("同一张单在企业系统里用过几个不同的键", 6L,
                ENTERPRISE.calls.stream().map(JudgeEnterprise.Call::key).distinct().count());
    }

    @Test
    @DisplayName("上一次没成功，下一次就换最久没试过的单：3 张总是超时的排在最前面，后面 20 张也在 90 秒里都登记上")
    void slowOnesDoNotBlock() throws Exception {
        for (int i = 0; i < 3; i++) ENTERPRISE.broken.add(approved());
        for (int i = 0; i < 20; i++) approved();
        ENTERPRISE.brokenMode = Mode.DOWN;
        // 不真等：每次轮到慢的那几张，把时钟拨过一个时限
        ENTERPRISE.whileWaiting = () -> {
            var last = ENTERPRISE.calls.getLast();
            if (ENTERPRISE.broken.contains(last.body().path("approvalId").asText())) CLOCK.advance(Duration.ofSeconds(2));
        };
        Instant end = CLOCK.instant().plusSeconds(90);
        for (int i = 0; i < 500 && CLOCK.instant().isBefore(end); i++) {
            if (!dispatcher.dispatchNext()) CLOCK.advance(Duration.ofSeconds(1));
        }
        Grade.equal("3 张慢的先批准，每次都等满 2 秒没有结果；接着批准 20 张正常的。90 秒以后，正常的登记上了几张", "20",
                read("select count(*) from approvals where sync_status = 'accepted'"));
    }

    @Test
    @DisplayName("探测轮着用不同的单，一张总是失败的单挡不住后面的；决定以后超过 24 小时还没登记上，才放弃")
    void poisonAndGiveUp() throws Exception {
        String poison = approved();
        ENTERPRISE.broken.add(poison);
        for (int i = 0; i < 3; i++) {
            dispatchAll();
            CLOCK.advance(Duration.ofSeconds(5));
        }
        String next = approved();
        for (int i = 0; i < 4; i++) {
            CLOCK.advance(Duration.ofSeconds(11));
            dispatchAll();
        }
        Grade.equal("第 1 张单每次都返回 500，把熔断器弄断开了。44 秒以后，后面那张的 syncStatus", "accepted", syncStatus(next));

        CLOCK.advance(Duration.ofHours(1));
        breaker.succeeded();
        ENTERPRISE.reset();
        execute("truncate outbox");
        String late = approved();
        ENTERPRISE.mode = Mode.DOWN;
        dispatchAll();
        CLOCK.advance(Duration.ofHours(23));
        dispatchAll();
        Grade.equal("企业系统一直返回 503，过了 23 小时的 syncStatus", "pending", syncStatus(late));
        CLOCK.advance(Duration.ofHours(2));
        dispatchAll();
        Grade.equal("企业系统一直返回 503，过了 25 小时的 syncStatus", "failed", syncStatus(late));
    }

    @Test
    @DisplayName("领走的事件，租约到期以前别人领不到；领走的进程中途退出，到期后重新发送，键不变；两个实例同时领，不重复，也不互相等")
    void leases() throws Exception {
        String first = approved();
        Duration lease = Duration.ofSeconds(32);
        boolean[] stolen = {false};
        // 发送要用 500 毫秒以内，租约应当比它长，1 秒以后也还领不到
        ENTERPRISE.whileWaiting = () -> stolen[0] = outbox.claim(
                CLOCK.instant().plusSeconds(1), CLOCK.instant().plus(lease), false).isPresent();
        dispatchAll();
        Grade.check(!stolen[0], "一个实例正在发送，回答还没到，另一个实例来领", "领不到", "又领走了一遍，会登记两次");
        Grade.equal("发送成功以后的 syncStatus", "accepted", syncStatus(first));

        ENTERPRISE.reset();
        approved();
        claim("领取第 2 张单", lease);
        CLOCK.advance(Duration.ofSeconds(30));
        dispatchAll();
        Grade.equal("领走它的进程退出了，租约还有 2 秒。这时调用了几次", 0, ENTERPRISE.calls.size());
        CLOCK.advance(Duration.ofSeconds(3));
        dispatchAll();
        Grade.equal("租约到期以后，应当重新发送。一共调用了几次", 1, ENTERPRISE.calls.size());

        ENTERPRISE.reset();
        approved();
        // 对方登记好了，结局却没写成，和进程这时退出一样
        refusingInserts("audit", () -> {
            try {
                dispatcher.dispatchNext();
            } catch (RuntimeException expected) {
                // 应当失败
            }
            return null;
        });
        CLOCK.advance(Duration.ofMinutes(2));
        dispatchAll();
        List<String> keys = ENTERPRISE.calls.stream().map(JudgeEnterprise.Call::key).toList();
        Grade.equal("对方登记成功以后进程退出，没来得及写结局。租约到期以后，一共调用了几次", 2, keys.size());
        Grade.equal("重新发送时的 Idempotency-Key 应当和上次一样", keys.getFirst(), keys.getLast());

        String locked = approved();
        String free = approved();
        judge.setAutoCommit(false);
        try (var query = judge.prepareStatement("select id from outbox where approval_id = ? for update")) {
            query.setString(1, locked);
            query.executeQuery();
            Outbox.Delivery other = Grade.within(Duration.ofSeconds(3),
                    "另一个实例正在领第 1 张，这边来领第 2 张，却一直在等", () -> claim("第 1 张正在被别人领，来领第 2 张", lease));
            Grade.equal("另一个实例正在领第 1 张，这边领到的", free, other.approvalId());
        } finally {
            judge.commit();
            judge.setAutoCommit(true);
        }
    }

    private Outbox.Delivery claim(String note, Duration lease) {
        return outbox.claim(CLOCK.instant(), CLOCK.instant().plus(lease), false)
                .orElseThrow(() -> Grade.failure(note, "领到一个事件", "没有领到"));
    }

    // ---- 第 4 步 ----

    /** 字段的先后、空格都和我们自己写出来的 JSON 不一样，验签时只能用收到的字节。 */
    private static String event(String eventId, String approvalId, String status, int sequence) {
        return JSON.createObjectNode()
                .put("status", status)
                .put("sequence", sequence)
                .put("externalId", "INC-777")
                .put("approvalId", approvalId)
                .put("eventId", eventId)
                .toString()
                .replace(",", ", ");
    }

    private static String sign(long timestamp, byte[] body, String secret) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            mac.update((timestamp + ".").getBytes(StandardCharsets.UTF_8));
            return "sha256=" + HexFormat.of().formatHex(mac.doFinal(body));
        } catch (java.security.GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    private HttpResponse<String> callback(byte[] body, long timestamp, String signature) {
        return raw("POST", "/webhooks/enterprise", BodyPublishers.ofByteArray(body),
                "Content-Type", "application/json",
                "X-Webhook-Timestamp", String.valueOf(timestamp),
                "X-Webhook-Signature", signature);
    }

    /** 签好名发过去。 */
    private HttpResponse<String> callback(String body) {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        long now = CLOCK.instant().getEpochSecond();
        return callback(bytes, now, sign(now, bytes, WEBHOOK_SECRET));
    }

    private void processAll() {
        for (int i = 0; i < 50 && inbox.processNext(); i++) {
            // 处理到没有为止
        }
    }

    private static String effects(String id) throws SQLException {
        return read("select action from audit where approval_id = ? and actor = 'enterprise' order by id", id);
    }

    @Test
    @DisplayName("回调的签名不对、没带签名，或者时间戳和现在相差超过 5 分钟，都返回 401，什么都不记下")
    void signature() throws Exception {
        String id = approved();
        String body = event("evt-1", id, "COMPLETED", 2);
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        long now = CLOCK.instant().getEpochSecond();
        String good = sign(now, bytes, WEBHOOK_SECRET);

        refused("换一把密钥签名", 401, "invalid_signature", callback(bytes, now, sign(now, bytes, random())));
        refused("签名以后改了正文", 401, "invalid_signature",
                callback(body.replace("INC-777", "INC-778").getBytes(StandardCharsets.UTF_8), now, good));
        refused("签名以后改了时间戳", 401, "invalid_signature", callback(bytes, now + 1, good));
        refused("只有一半的签名", 401, "invalid_signature", callback(bytes, now, good.substring(0, 39)));
        refused("没带签名", 401, "invalid_signature", raw("POST", "/webhooks/enterprise",
                BodyPublishers.ofString(body), "Content-Type", "application/json"));
        for (long shift : new long[] {-310, 310}) {
            refused("时间戳和现在相差 " + shift + " 秒，签名是对的", 401, "timestamp_out_of_window",
                    callback(bytes, now + shift, sign(now + shift, bytes, WEBHOOK_SECRET)));
        }
        Grade.equal("这些回调都不该记进收件箱", 0, count("inbox"));

        status("相差 280 秒，签名是对的", 202, callback(bytes, now - 280, sign(now - 280, bytes, WEBHOOK_SECRET)));
    }

    @Test
    @DisplayName("先验签再解析：签名不对时内容是什么都返回 401；签名对了，JSON 坏掉、缺必填字段返回 400")
    void verifyThenParse() throws Exception {
        String id = approved();
        long now = CLOCK.instant().getEpochSecond();
        for (String bad : new String[] {"garbage", "", "{\"eventId\":"}) {
            refused("签名不对，正文是 " + (bad.isEmpty() ? "空的" : bad), 401, "invalid_signature",
                    callback(bad.getBytes(StandardCharsets.UTF_8), now, "sha256=" + "0".repeat(64)));
        }
        for (String bad : new String[] {"garbage", "", "null", "[]", "{\"eventId\":", event("e", id, "SHIPPED", 2)}) {
            refused("签名对，正文是 " + (bad.isEmpty() ? "空的" : bad), 400, "invalid_json", callback(bad));
        }
        String right = event("evt-1", id, "COMPLETED", 2);
        for (String loose : new String[] {"2.9", "\"3\""}) {
            refused("签名对，sequence 是 " + loose, 400, "invalid_json",
                    callback(right.replaceFirst("(\"sequence\": ?)2", "$1" + loose.replace("\"", "\\\""))));
        }
        refused("签名对，status 是数字 1", 400, "invalid_json", callback(right.replace("\"COMPLETED\"", "1")));
        for (String field : new String[] {"eventId", "approvalId", "externalId", "status", "sequence"}) {
            ObjectNode partial = (ObjectNode) JSON.readTree(event("evt-1", id, "COMPLETED", 2));
            partial.remove(field);
            HttpResponse<String> response = callback(partial.toString());
            refused("签名对，正文里没有 " + field, 400, "invalid_request", response);
            Grade.equal("没有 " + field + "，error.details.fields", "[\"" + field + "\"]",
                    json(response).path("error").path("details").path("fields").toString());
        }
        Grade.equal("这些回调都不该记进收件箱", 0, count("inbox"));
        status("签名对，内容也对", 202, callback(event("evt-1", id, "COMPLETED", 2)));
    }

    @Test
    @DisplayName("收到回调先返回 202，处理放到后台：申请单正被别人锁着，也不用等")
    void answersFirst() throws Exception {
        String id = approved();
        HttpResponse<String> response = holding(id, () -> Grade.within(Duration.ofSeconds(3),
                "申请单被锁住时，回调一直没有得到回答",
                () -> callback(event("evt-1", id, "COMPLETED", 2))));
        status("申请单被锁住时收到回调", 202, response);
        Grade.equal("后台还没处理，syncStatus 应当没变", "pending",
                approval(person("ada"), id).path("syncStatus").asText());
        processAll();
        JsonNode after = approval(person("ada"), id);
        Grade.equal("后台处理以后的 syncStatus", "completed", after.path("syncStatus").asText());
        Grade.equal("后台处理以后的 externalId", "INC-777", after.path("externalId").asText());
        Grade.equal("审计里企业系统的动作", "enterprise.completed", effects(id));
    }

    @Test
    @DisplayName("同一个事件重放多少次，业务动作都只发生一次；编号相同、内容不同返回 409")
    void replay() throws Exception {
        String id = approved();
        String body = event("evt-1", id, "COMPLETED", 2);
        List<CompletableFuture<HttpResponse<String>>> racing = new ArrayList<>();
        for (int i = 0; i < 8; i++) racing.add(async(() -> callback(body)));
        int first = 0;
        for (var one : racing) {
            HttpResponse<String> response = one.get();
            Grade.check(response.statusCode() == 202 || response.statusCode() == 200,
                    "8 个一样的回调同时到达", "一个 202，其余 200", shown(response));
            if (response.statusCode() == 202) first++;
        }
        Grade.equal("8 个一样的回调同时到达，返回 202 的个数", 1, first);
        processAll();
        HttpResponse<String> later = callback(body);
        status("处理完以后又重放一次", 200, later);
        Grade.equal("重放时的 duplicate", true, json(later).path("duplicate").asBoolean());
        processAll();
        Grade.equal("审计里企业系统的动作", "enterprise.completed", effects(id));
        refused("编号还是 evt-1，状态换成 ACCEPTED", 409, "event_id_conflict",
                callback(event("evt-1", id, "ACCEPTED", 2)));
    }

    @Test
    @DisplayName("处理到一半失败，什么都没改，事件还在收件箱里，下次接着处理")
    void failedProcessing() throws Exception {
        String id = approved();
        status("收到回调", 202, callback(event("evt-1", id, "COMPLETED", 2)));
        refusingInserts("audit", () -> {
            try {
                inbox.processNext();
            } catch (RuntimeException expected) {
                // 应当失败
            }
            return null;
        });
        Grade.equal("审计写不进去，申请单的 syncStatus 却改了", "pending",
                approval(person("ada"), id).path("syncStatus").asText());
        processAll();
        Grade.equal("恢复以后再处理，syncStatus", "completed",
                approval(person("ada"), id).path("syncStatus").asText());
        Grade.equal("恢复以后再处理，审计里企业系统的动作", "enterprise.completed", effects(id));
    }

    @Test
    @DisplayName("回调乱序到达，旧的进展不覆盖新的；没有这张申请单的回调也不挡住后面的")
    void outOfOrder() throws Exception {
        String id = approved();
        status("一张不存在的申请单", 202, callback(event("evt-0", "apr_none", "COMPLETED", 2)));
        status("先到的是办结，第 2 次更新", 202, callback(event("evt-2", id, "COMPLETED", 2)));
        processAll();
        status("后到的是受理，第 1 次更新", 202, callback(event("evt-1", id, "ACCEPTED", 1)));
        processAll();
        Grade.equal("两个都处理完，syncStatus", "completed",
                approval(person("ada"), id).path("syncStatus").asText());
        dispatchAll();
        Grade.equal("我们自己的调用最后才得到回答（受理，第 1 次更新），syncStatus", "completed",
                approval(person("ada"), id).path("syncStatus").asText());
        Grade.equal("收件箱里还没处理的", "0",
                read("select count(*) from inbox where processed_at is null"));
    }

    @Test
    @DisplayName("请求体超过 64 KiB 返回 413，分块传输、没有 Content-Length 的也一样")
    void bodyLimit() {
        String id = approved();
        String body = event("evt-1", id, "COMPLETED", 2);
        String full = body + " ".repeat(64 * 1024 - body.length());
        status("正好 64 KiB 的回调", 202, callback(full));
        refused("多一个字节的回调", 413, "request_too_large", callback(full + " "));

        byte[] large = " ".repeat(200 * 1024).getBytes(StandardCharsets.UTF_8);
        refused("分块传输 200 KiB 的回调", 413, "request_too_large",
                raw("POST", "/webhooks/enterprise",
                        BodyPublishers.ofInputStream(() -> new ByteArrayInputStream(large)),
                        "Content-Type", "application/json"));
        refused("登录以后提交 200 KiB 的申请", 413, "request_too_large",
                submit(loggedIn("ada"), "big", draft("WO-1", "长".repeat(70_000))));
    }

    @Test
    @DisplayName("服务重启以后，申请单、待发送的事件、没处理完的回调和审计都还在，后台接着做完")
    void survivesRestart() throws Exception {
        CLOCK.set(Duration.ZERO);
        String id = approved();
        String other = approved();
        status("收到回调，还没处理", 202, callback(event("evt-1", other, "COMPLETED", 2)));

        List<String> args = arguments();
        args.removeIf(arg -> arg.startsWith("--bridge.workers"));
        args.add("--bridge.workers=true");
        try (ConfigurableApplicationContext again = start(args)) {
            JudgeBrowser ada = new JudgeBrowser(site(again));
            login(ada, "ada", url -> url);
            Grade.equal("重启以后，申请单的状态", "approved", approval(ada, id).path("status").asText());
            Grade.eventually(Duration.ofSeconds(10), "重启以后，待发送的事件应当接着发出去",
                    "syncStatus 是 accepted",
                    () -> approval(ada, id).path("syncStatus").asText(), "accepted"::equals);
            Grade.eventually(Duration.ofSeconds(10), "重启以后，没处理完的回调应当接着处理",
                    "syncStatus 是 completed",
                    () -> approval(ada, other).path("syncStatus").asText(), "completed"::equals);
            String audit = ada.get("/api/approvals/" + id + "/audit").body();
            Grade.check(audit.contains("approval.created") && audit.contains("approval.approved"),
                    "重启以后，审计应当还在", "有提交和批准两条", audit);
        }
    }

    private static <T> CompletableFuture<T> async(Callable<T> work) {
        CompletableFuture<T> result = new CompletableFuture<>();
        Thread.startVirtualThread(() -> {
            try {
                result.complete(work.call());
            } catch (Throwable e) {
                result.completeExceptionally(e);
            }
        });
        return result;
    }
}
