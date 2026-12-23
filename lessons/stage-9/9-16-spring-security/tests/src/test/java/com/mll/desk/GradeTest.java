package com.mll.desk;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.mll.desk.JudgeIdp.Tamper;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.net.http.HttpResponse;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import java.util.function.UnaryOperator;
import java.util.stream.Stream;
import mll.lessonkit.Grade;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.filter.OncePerRequestFilter;

@SpringBootTest(
        classes = DeskApplication.class,
        webEnvironment = WebEnvironment.RANDOM_PORT,
        properties = {"logging.level.root=off", "server.address=127.0.0.1"})
@Import({GradeTest.Forgotten.class, GradeTest.Watcher.class})
class GradeTest {
    private static final JudgeIdp IDP = startIdp();
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final String[] PAGE = {"Accept", "text/html,*/*;q=0.8"};

    @LocalServerPort
    private int port;

    private static JudgeIdp startIdp() {
        try {
            return JudgeIdp.start(0);
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    @DynamicPropertySource
    static void address(DynamicPropertyRegistry registry) {
        registry.add("idp.issuer", IDP::issuer);
    }

    /** 后来加上、忘了写进安全规则的地址。 */
    @TestConfiguration
    @RestController
    static class Forgotten {
        @GetMapping({"/report", "/api/report"})
        String report() {
            return "内部报表";
        }

        @PostMapping("/report")
        String rebuild() {
            return "重新生成了报表";
        }
    }

    /** 排在所有过滤器前面：回答判题「连上的是不是这个应用」，再记下没有被处理的异常。 */
    @Component
    @Order(Ordered.HIGHEST_PRECEDENCE)
    static class Watcher extends OncePerRequestFilter {
        private static final String PATH = "/judge-" + UUID.randomUUID();
        private static volatile Throwable crash;

        @Override
        protected void doFilterInternal(
                HttpServletRequest request, HttpServletResponse response, FilterChain chain)
                throws ServletException, IOException {
            if (request.getRequestURI().equals(PATH)) {
                response.getWriter().write(PATH);
                return;
            }
            crash = null;
            try {
                chain.doFilter(request, response);
            } catch (ServletException | IOException | RuntimeException | Error e) {
                crash = e;
                throw e;
            }
        }

        /** 最里面的那个异常，和它经过的第一行练习代码。 */
        static String describe() {
            Throwable cause = crash;
            if (cause == null) return "";
            while (cause.getCause() != null) cause = cause.getCause();
            String place = Stream.of(cause.getStackTrace())
                    .filter(frame -> frame.getClassName().startsWith("com.mll.desk."))
                    .findFirst()
                    .map(frame -> "，在 " + frame.getFileName() + " 第 " + frame.getLineNumber() + " 行")
                    .orElse("");
            return "，应用抛出了 " + cause.getClass().getSimpleName() + "：" + cause.getMessage() + place;
        }
    }

    @AfterAll
    static void stop() {
        IDP.close();
    }

    @BeforeEach
    void reset() throws InterruptedException {
        IDP.tamper = Tamper.NONE;
        Grade.confirmServer(port, Watcher.PATH, Watcher.PATH);
    }

    private JudgeBrowser browser() {
        return new JudgeBrowser("http://127.0.0.1:" + port);
    }

    private static String token(String user) throws Exception {
        return IDP.accessToken(user, Tamper.NONE);
    }

    private static String[] bearer(String token) {
        return new String[] {
            "Authorization", "Bearer " + token, "Content-Type", "application/json"
        };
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
        if (body.length() > 160) body = body.substring(0, 160) + "…";
        String location = JudgeBrowser.location(response);
        return "状态码 " + response.statusCode()
                + (response.statusCode() == 500 ? Watcher.describe() : "")
                + (location.isEmpty() ? "" : "，跳到 " + location.replaceAll("\\?.*", "?…"))
                + (body.isEmpty() ? "" : "，内容 " + body);
    }

    private static void status(String note, int expected, HttpResponse<String> response) {
        Grade.check(response.statusCode() == expected, note, "状态码 " + expected, shown(response));
    }

    /** 走完登录：在身份提供方选 user，一路跟着跳转，直到不再跳。callback 可以改掉回调地址。 */
    private static HttpResponse<String> login(
            JudgeBrowser browser, String user, UnaryOperator<String> callback) {
        HttpResponse<String> response = browser.get("/me", PAGE);
        boolean visited = false;
        for (int i = 0; i < 10 && response.statusCode() / 100 == 3; i++) {
            String next = JudgeBrowser.location(response);
            if (next.startsWith(IDP.issuer() + "/authorize")) {
                visited = true;
                next = JudgeBrowser.location(browser.get(next + "&user=" + user));
                next = callback.apply(next);
            }
            response = browser.get(next, PAGE);
            if (next.contains("error")) break;
        }
        Grade.check(visited, "没登录的浏览器打开 /me，应当被带到身份提供方登录",
                "跳转到 " + IDP.issuer() + "/authorize?…", shown(response));
        return response;
    }

    private static HttpResponse<String> login(JudgeBrowser browser, String user) {
        return login(browser, user, url -> url);
    }

    private static String whoami(JudgeBrowser browser) {
        HttpResponse<String> me = browser.get("/me", "Accept", "application/json");
        return me.statusCode() == 200 ? json(me).path("name").asText() : "没有登录";
    }

    private JudgeBrowser loggedIn(String user) {
        JudgeBrowser browser = browser();
        HttpResponse<String> last = login(browser, user);
        Grade.check(user.equals(whoami(browser)), "正常登录应当成功",
                "GET /me 返回 " + user, whoami(browser) + "；登录的最后一步：" + shown(last));
        return browser;
    }

    /** 正常的能登录，动过手脚的 ID Token 不能登录。 */
    private void refuses(Tamper tamper, String note) {
        loggedIn("ada");
        IDP.tamper = tamper;
        JudgeBrowser browser = browser();
        login(browser, "ada");
        Grade.equal(note, "没有登录", whoami(browser));
    }

    @Test
    @DisplayName("浏览器打开需要登录的地址，走完授权码加 PKCE 的流程后登录成功，回到原来的地址")
    void loginSucceeds() {
        JudgeBrowser browser = browser();
        String[] before = {""};
        HttpResponse<String> last = login(browser, "ada", url -> {
            before[0] = browser.cookies.getOrDefault("JSESSIONID", "");
            return url;
        });
        Grade.equal("登录以后应当回到最初要打开的地址", "/me", last.uri().getPath());
        status("登录以后回到 /me", 200, last);
        Grade.equal("GET /me 里的 name 应当是登录的人", "ada", json(last).path("name").asText());

        Map<String, String> request = IDP.lastAuthorize;
        Grade.equal("跳去授权端点时要带上 PKCE 的 code_challenge，方法用 S256", "S256",
                request.getOrDefault("code_challenge_method", "（没有带）"));
        Grade.check(request.containsKey("state") && request.containsKey("nonce"),
                "跳去授权端点时要带上 state 和 nonce", "两个都有", String.join("、", request.keySet()));
        Grade.check(IDP.lastToken.containsKey("code_verifier"),
                "换令牌时要交出 code_verifier", "有 code_verifier",
                String.join("、", IDP.lastToken.keySet()));
        Grade.check(!browser.cookies.getOrDefault("JSESSIONID", "").equals(before[0]),
                "登录前后的会话编号应当不同，否则别人事先塞进来的编号也登录了",
                "换一个新的编号", "还是原来的编号");
    }

    @Test
    @DisplayName("回调里的 state 和发起登录时的不一样，不能登录，也不去换令牌")
    void state() {
        loggedIn("ada");
        int before = IDP.tokenRequests.get();
        JudgeBrowser browser = browser();
        login(browser, "ada", url -> url.replaceAll("state=[^&]*", "state=made-up"));
        Grade.equal("把回调地址里的 state 换掉", "没有登录", whoami(browser));
        Grade.equal("state 不对时，请求令牌端点的次数", 0, IDP.tokenRequests.get() - before);
    }

    @Test
    @DisplayName("ID Token 的签名和公钥对不上，不能登录")
    void signature() {
        refuses(Tamper.SIGNATURE, "ID Token 是用另一把私钥签名的");
    }

    @Test
    @DisplayName("ID Token 的 iss 不是配置的身份提供方，不能登录")
    void issuer() {
        refuses(Tamper.ISSUER, "ID Token 的 iss 是另一家");
    }

    @Test
    @DisplayName("ID Token 的 aud 不是本站，不能登录")
    void audience() {
        refuses(Tamper.AUDIENCE, "ID Token 是签发给另一个应用的");
    }

    @Test
    @DisplayName("ID Token 已经过期，不能登录")
    void expiry() {
        refuses(Tamper.EXPIRED, "ID Token 在 10 分钟前就过期了");
    }

    @Test
    @DisplayName("ID Token 的 nonce 不是这次登录的，不能登录")
    void nonce() {
        refuses(Tamper.NONCE, "ID Token 里的 nonce 属于另一次登录");
    }

    @Test
    @DisplayName("调用接口要带有效的访问令牌：没带、伪造、过期、别家签发、签发给别人的都返回 401 和 JSON")
    void apiNeedsToken() throws Exception {
        JudgeBrowser caller = browser();
        status("带着有效的访问令牌 GET /api/notes", 200, caller.get("/api/notes", bearer(token("ada"))));

        Map<String, HttpResponse<String>> refused = new LinkedHashMap<>();
        refused.put("没带令牌", caller.get("/api/notes"));
        refused.put("令牌只是一串字", caller.get("/api/notes", bearer("abc")));
        refused.put("签名和公钥对不上", caller.get("/api/notes",
                bearer(IDP.accessToken("ada", Tamper.SIGNATURE))));
        refused.put("令牌过期了", caller.get("/api/notes",
                bearer(IDP.accessToken("ada", Tamper.EXPIRED))));
        refused.put("令牌的 iss 是另一家", caller.get("/api/notes",
                bearer(IDP.accessToken("ada", Tamper.ISSUER))));
        refused.put("令牌的 aud 是另一个应用", caller.get("/api/notes",
                bearer(IDP.accessToken("ada", Tamper.AUDIENCE))));
        refused.forEach((reason, response) -> {
            status(reason, 401, response);
            Grade.equal(reason + "，返回的 error.code", "unauthorized",
                    json(response).path("error").path("code").asText());
        });
    }

    @Test
    @DisplayName("用量统计只有管理员能看：普通用户从接口和页面访问都返回 403")
    void roles() throws Exception {
        JudgeBrowser caller = browser();
        status("管理员 carol（令牌的 roles 里有 ADMIN）GET /api/admin/usage", 200,
                caller.get("/api/admin/usage", bearer(token("carol"))));
        HttpResponse<String> api = caller.get("/api/admin/usage", bearer(token("ada")));
        status("普通用户 ada GET /api/admin/usage", 403, api);
        Grade.equal("普通用户 ada GET /api/admin/usage，返回的 error.code", "forbidden",
                json(api).path("error").path("code").asText());
        status("管理员 carol（ID Token 的 roles 里有 ADMIN）登录后 GET /desk/usage", 200, loggedIn("carol").get("/desk/usage"));
        status("普通用户 ada 登录后 GET /desk/usage", 403, loggedIn("ada").get("/desk/usage"));

        String note = "root 只是名字叫 root，ID Token 和访问令牌里的 roles 都没有 ADMIN。";
        status(note + "GET /api/admin/usage", 403,
                caller.get("/api/admin/usage", bearer(token("root"))));
        status(note + "登录后 GET /desk/usage", 403, loggedIn("root").get("/desk/usage"));
    }

    @Test
    @DisplayName("身份提供方换了签名密钥，不用重启，新旧令牌都能用")
    void rotation() throws Exception {
        JudgeBrowser caller = browser();
        String old = token("ada");
        status("换密钥之前签发的令牌", 200, caller.get("/api/notes", bearer(old)));
        IDP.rotateKey();
        status("换密钥之后签发的令牌", 200, caller.get("/api/notes", bearer(token("ada"))));
        status("换密钥之后，再用旧的令牌", 200, caller.get("/api/notes", bearer(old)));
    }

    /** 页面脚本取到的 CSRF 令牌：请求头的名字和值。 */
    private static String[] csrfHeader(JudgeBrowser browser) {
        HttpResponse<String> response = browser.get("/desk/csrf");
        JsonNode csrf = json(response);
        Grade.check(csrf.hasNonNull("headerName") && csrf.hasNonNull("token"),
                "登录后 GET /desk/csrf 没有取到 CSRF 令牌。看看管页面的那条链是不是关掉了 CSRF 防护",
                "状态码 200，内容里有 headerName 和 token", shown(response));
        return new String[] {csrf.path("headerName").asText(), csrf.path("token").asText()};
    }

    @Test
    @DisplayName("退出以后，退出前的会话 Cookie 不能再用")
    void logout() {
        JudgeBrowser browser = loggedIn("ada");
        Map<String, String> before = Map.copyOf(browser.cookies);
        HttpResponse<String> response = browser.post("/logout", csrfHeader(browser));
        browser.cookies.putAll(before);
        Grade.equal("登录后带上 CSRF 令牌 POST /logout（" + shown(response) + "），再拿退出前的 Cookie 去访问 /me",
                "没有登录", whoami(browser));
    }

    @Test
    @DisplayName("浏览器登录后，写操作要带 CSRF 令牌；带访问令牌的接口不需要，也不认会话 Cookie")
    void csrf() throws Exception {
        JudgeBrowser browser = loggedIn("ada");
        String body = "{\"text\":\"页面上写的\"}";
        String[] type = {"Content-Type", "application/json"};
        String[] csrf = csrfHeader(browser);
        status("登录后带上 CSRF 令牌 POST /desk/notes", 201, browser.send("POST", "/desk/notes", body,
                "Content-Type", "application/json", csrf[0], csrf[1]));
        status("登录后不带 CSRF 令牌 POST /desk/notes", 403,
                browser.send("POST", "/desk/notes", body, type));
        status("判题新加了 POST /report，登录后带上 CSRF 令牌访问", 200,
                browser.post("/report", csrf));
        status("判题新加了 POST /report，登录后不带 CSRF 令牌访问。以后新加的写操作也要自动受保护", 403,
                browser.post("/report"));
        browser.post("/logout");
        Grade.equal("登录后不带 CSRF 令牌 POST /logout，应当被拒绝，再 GET /me", "ada", whoami(browser));

        JudgeBrowser caller = browser();
        status("带访问令牌 POST /api/notes", 201,
                caller.send("POST", "/api/notes", body, bearer(token("ada"))));
        Grade.equal("接口是无会话的，不应当种下 Cookie", Map.of(), caller.cookies);
        status("只带登录后的会话 Cookie，GET /api/notes", 401, browser.get("/api/notes"));
    }

    private String givenNote(JudgeBrowser caller, String text) throws Exception {
        HttpResponse<String> created = caller.send("POST", "/api/notes",
                "{\"text\":\"" + text + "\"}", bearer(token("ada")));
        status("ada POST /api/notes", 201, created);
        return "/api/notes/" + json(created).path("id").asText();
    }

    private static void intact(JudgeBrowser caller, String note, String url, String text)
            throws Exception {
        HttpResponse<String> found = caller.get(url, bearer(token("ada")));
        status(note, 200, found);
        Grade.equal(note, text, json(found).path("text").asText());
    }

    @Test
    @DisplayName("只能读到自己的笔记：读别人的和读不存在的，返回一样的 404")
    void readOthers() throws Exception {
        JudgeBrowser caller = browser();
        String url = givenNote(caller, "ada 的合同");
        intact(caller, "ada 读自己的笔记", url, "ada 的合同");
        HttpResponse<String> missing = caller.get("/api/notes/none", bearer(token("bob")));
        for (String other : new String[] {"bob", "carol"}) {
            HttpResponse<String> found = caller.get(url, bearer(token(other)));
            status(other + " 读 ada 的笔记", 404, found);
            Grade.equal(other + " 读 ada 的笔记，内容应当和读不存在的编号时一样",
                    missing.body(), found.body());
        }
        String list = caller.get("/api/notes", bearer(token("bob"))).body();
        Grade.check(!list.contains("ada 的合同"), "bob 的笔记列表里不应当有 ada 的笔记", "[]", list);
    }

    @Test
    @DisplayName("只能改、删自己的笔记：动别人的返回 404，数据不变")
    void writeOthers() throws Exception {
        JudgeBrowser caller = browser();
        String url = givenNote(caller, "第一版");
        String body = "{\"text\":\"第二版\"}";
        status("ada 改自己的笔记", 200, caller.send("PUT", url, body, bearer(token("ada"))));
        intact(caller, "ada 改过以后再读", url, "第二版");

        String hacked = "{\"text\":\"被改掉了\"}";
        int changed = caller.send("PUT", url, hacked, bearer(token("bob"))).statusCode();
        intact(caller, "bob 改 ada 的笔记之后（bob 得到状态码 " + changed + "），ada 再读", url, "第二版");
        int removed = caller.send("DELETE", url, null, bearer(token("bob"))).statusCode();
        intact(caller, "bob 删 ada 的笔记之后（bob 得到状态码 " + removed + "），ada 再读", url, "第二版");
        Grade.equal("bob 改、删 ada 的笔记，得到的状态码", "404、404", changed + "、" + removed);

        status("ada 删自己的笔记", 204, caller.send("DELETE", url, null, bearer(token("ada"))));
        status("ada 删过以后再读", 404, caller.get(url, bearer(token("ada"))));
    }

    @Test
    @DisplayName("首页不登录也能看，请求写错时能看到真正的错误；后来新加、没写进规则的地址，不登录看不到")
    void denyByDefault() {
        status("不登录 GET /", 200, browser().get("/", PAGE));
        HttpResponse<String> wrong = browser().get("/", "Accept", "application/json");
        int code = wrong.statusCode();
        Grade.check(code >= 400 && code != 401 && code != 403,
                "不登录 GET /，指明只要 JSON，首页给不了。出错后 Spring Boot 会在内部转发到 /error，"
                        + "它没有放行时，真正的错误就看不到了",
                "状态码 406", shown(wrong));
        for (String url : new String[] {"/report", "/api/report"}) {
            HttpResponse<String> response = browser().get(url);
            Grade.check(!response.body().contains("内部报表"),
                    "判题新加了 " + url + "，不登录去访问", "看不到内容", shown(response));
        }
    }
}
