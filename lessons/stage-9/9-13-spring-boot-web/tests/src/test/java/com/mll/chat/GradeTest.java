package com.mll.chat;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.Filter;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Queue;
import java.util.UUID;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Supplier;
import mll.lessonkit.Grade;
import mll.lessonkit.GradeFailure;
import org.apache.catalina.connector.Request;
import org.apache.catalina.connector.Response;
import org.apache.catalina.valves.ValveBase;
import org.apache.coyote.AbstractProtocol;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.slf4j.MDC;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.Banner;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.context.properties.bind.BindException;
import org.springframework.boot.context.properties.bind.validation.BindValidationException;
import org.springframework.boot.origin.Origin;
import org.springframework.boot.origin.PropertySourceOrigin;
import org.springframework.boot.origin.TextResourceOrigin;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.boot.web.embedded.tomcat.TomcatServletWebServerFactory;
import org.springframework.boot.web.embedded.tomcat.TomcatWebServer;
import org.springframework.boot.web.server.WebServerFactoryCustomizer;
import org.springframework.boot.web.servlet.context.ServletWebServerApplicationContext;
import org.springframework.context.ApplicationContextInitializer;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.core.env.MapPropertySource;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.validation.FieldError;
import org.springframework.validation.ObjectError;
import org.springframework.web.context.request.NativeWebRequest;
import org.springframework.web.context.request.async.DeferredResult;
import org.springframework.web.context.request.async.DeferredResultProcessingInterceptor;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.web.servlet.config.annotation.AsyncSupportConfigurer;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

@SpringBootTest(
        classes = ChatApplication.class,
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {
            "chat.heartbeat=200ms",
            "chat.timeout=4s",
            "logging.level.root=error",
            // 只监听本机地址：端口已经被别的程序占着时直接启动失败，不会两个程序各听一半
            "server.address=127.0.0.1"
        })
@ContextConfiguration(initializers = GradeTest.ShortAsyncTimeout.class)
@Import({GradeTest.FakeModelConfiguration.class, GradeTest.ProbeConfiguration.class})
class GradeTest {
    private static final Duration WAIT = Duration.ofSeconds(3);
    private static final String LEAK = "10.0.3.7";
    private static final String PROBE = "/judge-probe";
    private static final String MARK = UUID.randomUUID().toString();
    private static final String FILTER_FAILS = "/judge-filter-fails";
    private static final String BIG = "长".repeat(20_000);
    private static final int PLENTY = 5000;
    private static final Duration LONGEST_WRITE = Duration.ofSeconds(30);
    private static int verifiedPort = -1;

    @LocalServerPort
    private int port;

    @Autowired
    private FakeModel model;

    @Autowired
    private Map<String, Filter> filters;

    @Autowired
    private ServletWebServerApplicationContext application;

    private final ObjectMapper json = new ObjectMapper();
    private final HttpClient http = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).build();
    private final List<SseClient> clients = new ArrayList<>();
    private final List<Socket> stalled = new ArrayList<>();

    @BeforeAll
    static void watchThreads() {
        Crashes.watchThreads();
    }

    /** 确认连上的是这次启动的应用，再开始判题。 */
    @BeforeEach
    void rightApplication() throws IOException {
        Crashes.forget();
        if (port == verifiedPort) return;
        String answer;
        try {
            HttpRequest request = HttpRequest.newBuilder(uri(PROBE)).timeout(WAIT).build();
            answer = http.send(request, HttpResponse.BodyHandlers.ofString()).body();
        } catch (IOException e) {
            answer = e.toString();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return;
        }
        if (MARK.equals(answer)) {
            verifiedPort = port;
            return;
        }
        String problem = "判题启动了应用，连 127.0.0.1:" + port + " 得到的却不是它的回答，端口可能被别的程序占了";
        Files.writeString(Path.of(System.getenv("MLL_JUDGE_ENVIRONMENT")), problem);
        throw Grade.failure(problem, "连上判题启动的应用", shorten(answer));
    }

    @AfterEach
    void stopEverything() {
        model.streams.values().forEach(stream -> {
            stream.thawed.countDown();
            stream.close();
        });
        model.streams.clear();
        model.many = null;
        SlowReturn.millis = 0;
        model.crowd.forEach(FakeStream::close);
        model.crowd.clear();
        clients.forEach(SseClient::close);
        for (Socket socket : stalled) {
            try {
                socket.close();
            } catch (IOException e) {
                // 已经断开
            }
        }
    }

    @Test
    @DisplayName("每个响应都带 X-Request-Id，出错的响应也带；请求自己带了合法的编号就沿用")
    void requestId() throws Exception {
        String first = requestIdOf(null);
        String second = requestIdOf(null);
        Grade.check(
                first != null && !first.isBlank(),
                "对不存在的地址发请求，404 响应里没有 X-Request-Id",
                "每个响应都有编号，包括没有进到控制器的",
                "响应头里没有 X-Request-Id");
        Grade.check(!first.equals(second), "两个请求的编号一样", "每个请求一个新编号", "两次都是 " + first);
        Grade.equal("请求头带了 X-Request-Id: req-42，响应里应当还是它", "req-42", requestIdOf("req-42"));
        String tooLong = "x".repeat(500);
        Grade.check(
                !tooLong.equals(requestIdOf(tooLong)),
                "请求带了 500 个字符的编号，被原样沿用了。它会写进每一行日志",
                "只沿用格式正常的编号，其余的换成新生成的",
                "响应里是同样的 500 个字符");
        String odd = "a b\"<script>";
        Grade.check(
                !odd.equals(requestIdOf(odd)),
                "请求带了含有空格、引号和尖括号的编号，被原样沿用了",
                "只沿用由字母、数字、- 和 _ 组成的编号",
                "响应里是 " + odd);
        HttpResponse<Void> wrongMethod =
                http.send(HttpRequest.newBuilder(uri("/api/chat")).timeout(WAIT).build(), HttpResponse.BodyHandlers.discarding());
        Grade.check(
                wrongMethod.headers().firstValue("X-Request-Id").isPresent(),
                "GET /api/chat 的 " + wrongMethod.statusCode() + " 响应里没有 X-Request-Id。这种请求找不到处理方法，不会经过拦截器",
                "编号写在过滤器里，所有请求都经过",
                "响应头里没有 X-Request-Id");
        for (Filter filter : filters.values()) {
            if (!filter.getClass().getName().startsWith("com.mll.chat.") || filter instanceof FailingFilter) continue;
            MDC.clear();
            filter.doFilter(new MockHttpServletRequest("GET", "/"), new MockHttpServletResponse(), new MockFilterChain());
            Map<String, String> left = MDC.getCopyOfContextMap();
            MDC.clear();
            Grade.check(
                    left == null || left.isEmpty(),
                    "请求处理完了，MDC 里的编号没有清掉。平台线程会接着处理下一个请求，日志里就是上一个人的编号",
                    "在 finally 里 MDC.remove",
                    "MDC 里还有 " + left);
        }
    }

    private String requestIdOf(String given) throws Exception {
        HttpRequest.Builder request = HttpRequest.newBuilder(uri("/no-such-page")).timeout(WAIT);
        if (given != null) request.header("X-Request-Id", given);
        return http.send(request.build(), HttpResponse.BodyHandlers.discarding())
                .headers()
                .firstValue("X-Request-Id")
                .orElse(null);
    }

    @Test
    @DisplayName("问题没填、超过 2000 字，或请求体不是合法的 JSON：返回 400 和统一格式的错误，不调用模型")
    void badRequest() throws Exception {
        model.opened.set(0);
        Map<String, String> bodies = new LinkedHashMap<>();
        bodies.put("没有 question 字段", "{}");
        bodies.put("question 是空格", "{\"question\":\"   \"}");
        bodies.put("question 有 2001 个字", "{\"question\":\"" + "长".repeat(2001) + "\"}");
        for (var entry : bodies.entrySet()) {
            JsonNode error = errorOf(entry.getKey(), entry.getValue(), 400);
            Grade.equal(entry.getKey() + "，error.code 不对", "invalid_request", error.path("code").asText());
            Grade.equal(
                    entry.getKey() + "，error.details.fields 应当写明是哪个字段",
                    "[\"question\"]",
                    error.path("details").path("fields").toString());
        }
        Map<String, String> broken = new LinkedHashMap<>();
        broken.put("请求体只有半截", "{\"question\":");
        broken.put("question 是一个对象", "{\"question\":{\"a\":1}}");
        for (var entry : broken.entrySet()) {
            JsonNode error = errorOf(entry.getKey(), entry.getValue(), 400);
            Grade.equal(entry.getKey() + "，error.code 不对", "invalid_json", error.path("code").asText());
            String text = error.toString();
            Grade.check(
                    !text.contains("com.") && !text.contains("JSON parse") && !text.contains("Unexpected"),
                    entry.getKey() + "，错误里带着解析器的原文，暴露了类名和内部细节",
                    "一句自己写的说明，原文只留在服务端",
                    text);
        }
        Grade.equal("这些请求都不合法，却调用了模型", 0, model.opened.get());

        FakeStream stream = model.prepare("长".repeat(2000));
        stream.end();
        SseClient client = ask("长".repeat(2000));
        client.awaitEnd("正好 2000 字的问题");
        Grade.check(client.status != 400, "正好 2000 字的问题也被拒绝了", "2000 字以内都能提问", "状态码 400");
    }

    private JsonNode errorOf(String what, String body, int status) throws Exception {
        HttpRequest request = post(body).header("Accept", "text/event-stream").timeout(WAIT).build();
        HttpResponse<String> response = http.send(request, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        boolean passed = status == 400 && model.opened.get() > 0;
        String hint = passed ? "。请求没有被拦下来，检查 chat 的参数前有没有 @Valid" : "";
        Grade.equal(what + "，状态码不对" + hint, status, response.statusCode());
        return errorIn(what, response.body());
    }

    private JsonNode errorIn(String what, String body) {
        String wanted = "{\"error\":{\"code\":\"…\",\"message\":\"…\"}}";
        Grade.check(
                !body.isBlank(),
                what + "，响应体是空的。请求带着 Accept: text/event-stream，错误响应要写明自己是 application/json",
                wanted,
                "空的响应体");
        JsonNode error;
        try {
            error = json.readTree(body).path("error");
        } catch (JsonProcessingException e) {
            throw Grade.failure(what + "，响应体不是 JSON", wanted, shorten(body));
        }
        boolean ok = error.path("code").isTextual() && !error.path("message").asText().isBlank();
        Grade.check(ok, what + "，响应体不是约定的格式", wanted, shorten(body));
        return error;
    }

    @Test
    @DisplayName("地址或方法不对，或者代码、过滤器里出了没想到的异常：状态码正确，格式统一，不带内部信息")
    void otherErrors() throws Exception {
        expectError("GET /no-such-page", "GET", "/no-such-page", null, 404);
        expectError("GET /api/chat，这个地址只接受 POST", "GET", "/api/chat", null, 405);
        model.prepare("空指针").broken = true;
        JsonNode inside = expectError("ChatModel.open 抛出 IllegalStateException", "POST", "/api/chat", "空指针", 500);
        Grade.equal("ChatModel.open 抛出 IllegalStateException，error.code 不对", "internal_error", inside.path("code").asText());
        JsonNode outside = expectError("过滤器抛出 IllegalStateException", "GET", FILTER_FAILS, null, 500);
        Grade.equal("过滤器抛出 IllegalStateException，error.code 不对", "internal_error", outside.path("code").asText());
    }

    private JsonNode expectError(String what, String method, String path, String question, int status)
            throws Exception {
        String body = question == null ? "" : json.writeValueAsString(Map.of("question", question));
        HttpRequest request = HttpRequest.newBuilder(uri(path))
                .header("Content-Type", "application/json")
                .header("Accept", "text/event-stream")
                .method(method, HttpRequest.BodyPublishers.ofString(body))
                .timeout(WAIT)
                .build();
        HttpResponse<String> response = http.send(request, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        Grade.equal(what + "，状态码不对", status, response.statusCode());
        JsonNode error = errorIn(what, response.body());
        noLeak(what, error);
        return error;
    }

    @Test
    @DisplayName("回复逐片发出：模型给出一片，客户端就收到一片")
    void tokenByToken() throws Exception {
        FakeStream stream = model.prepare("逐片");
        SseClient client = ask("逐片");
        for (String token : List.of("第一片", "第二片", "第三片")) {
            stream.give(token);
            // 下一片还没有给模型，这时必须已经收到这一片
            Event event = client.next(WAIT);
            Grade.check(
                    event != null,
                    "模型给出了「" + token + "」，还在等下一片，客户端却没有收到它",
                    "收到 event: delta，text 是「" + token + "」",
                    client.progress());
            Grade.equal("收到的事件不对", "delta「" + token + "」", event.name + "「" + text(event) + "」");
        }
        stream.end();
        client.awaitEnd("模型说完以后");
    }

    @Test
    @DisplayName("响应是 SSE：换行和空行原样还原，最后一条是 done，并告诉代理不要缓冲")
    void format() throws Exception {
        List<String> tokens = List.of("第一段\n\n", "- 甲\r\n- 乙", " 前后有空格 ", "\"引号\"和\\反斜杠", "event: fake");
        FakeStream stream = model.prepare("格式");
        tokens.forEach(stream::give);
        stream.end();
        SseClient client = ask("格式");
        List<Event> events = client.awaitEnd("模型说完以后");
        Grade.equal("状态码不对", 200, client.status);
        String type = client.header("Content-Type");
        Grade.check(type.startsWith("text/event-stream"), "Content-Type 不对", "text/event-stream", type);
        String cache = client.header("Cache-Control");
        Grade.check(cache.contains("no-cache"), "没有告诉浏览器和代理不要缓存", "Cache-Control 里有 no-cache", cache);
        Grade.equal("Nginx 默认会攒一批再转发，要用 X-Accel-Buffering 关掉", "no", client.header("X-Accel-Buffering"));
        Grade.check(
                !events.isEmpty() && events.getLast().name.equals("done"),
                "最后一条事件不是 done，客户端分不清是说完了还是断了",
                "delta × " + tokens.size() + "，done",
                String.join("，", events.stream().map(Event::name).toList()));
        List<String> texts = new ArrayList<>();
        for (Event event : events.subList(0, events.size() - 1)) texts.add(text(event));
        Grade.equal("各条 delta 的 text 和模型给出的不一样", tokens, texts);
    }

    @Test
    @DisplayName("20 个对话同时进行，每个都能马上收到自己的第一片")
    void manyAtOnce() throws Exception {
        int count = 20;
        int threads = platformThreads();
        List<SseClient> all = new ArrayList<>();
        for (int i = 0; i < count; i++) {
            model.prepare("同时" + i).give("第一片" + i);
            all.add(ask("同时" + i));
        }
        long deadline = System.nanoTime() + WAIT.toNanos();
        List<Integer> waiting = new ArrayList<>();
        for (int i = 0; i < count; i++) {
            Event event = all.get(i).next(Duration.ofNanos(Math.max(1, deadline - System.nanoTime())));
            if (event == null) waiting.add(i + 1);
            else Grade.equal("第 " + (i + 1) + " 个对话收到了别人的内容", "第一片" + i, text(event));
        }
        Grade.check(
                waiting.size() < count,
                "模型给每个对话都生成了第一片，一个对话也没有收到",
                count + " 个对话都收到第一片",
                "第 1 个对话" + all.getFirst().progress());
        Grade.check(
                waiting.isEmpty(),
                "模型给每个对话都生成了第一片，回复都还没说完，有的对话却一片也没收到：发送任务在排队等线程",
                count + " 个对话都收到第一片",
                "收到的有 " + (count - waiting.size()) + " 个，没收到的有 " + waiting.size() + " 个");
        for (int i = 0; i < count; i++) model.streams.get("同时" + i).end();
        for (SseClient client : all) client.awaitEnd("模型说完以后");
        Grade.eventually(
                WAIT,
                count + " 个对话都结束了，它们用的线程还在。是不是每次对话新建了一个线程池，没有关",
                "多出来的平台线程不到 " + count / 2 + " 个",
                () -> platformThreads() - threads,
                extra -> extra < count / 2);
    }

    /** 不算测试的客户端和虚拟线程自己的调度线程。虚拟线程本来就不在里面。 */
    private static int platformThreads() {
        return (int) Thread.getAllStackTraces().keySet().stream()
                .map(Thread::getName)
                .filter(name -> !name.startsWith("HttpClient") && !name.startsWith("ForkJoinPool"))
                .count();
    }

    @Test
    @DisplayName("一批客户端连上以后停住不读，别的请求照常响应")
    void stalledClients() throws Exception {
        // 比载体线程多，每个都占住一个的话，整个应用就没有线程可用了
        int count = Runtime.getRuntime().availableProcessors() + 4;
        model.many = () -> {
            FakeStream stream = new FakeStream();
            for (int i = 0; i < 40; i++) stream.give(BIG);
            stream.then = BIG;
            return stream;
        };
        SlowReturn.millis = 50;
        for (int i = 0; i < count; i++) stall("停住");
        boolean opened = Grade.eventually(
                WAIT,
                count + " 个客户端发来了对话请求，没有全部开始生成",
                "调用 " + count + " 次 ChatModel.open",
                () -> model.crowd.size(),
                size -> size == count) != null;
        Thread.sleep(500);
        String what = count + " 个客户端发来对话请求，然后停住不读。这时另一个请求";
        try {
            requestIdOf(null);
        } catch (HttpTimeoutException e) {
            throw Grade.failure(
                    what + "一直没有响应：发送线程都卡在 emitter 的锁上，把虚拟线程的载体占满了",
                    "emitter 接上连接以后再开始发送，见 AfterReturn",
                    "3 秒没有响应");
        }
        SseClient client = new SseClient(json.writeValueAsString(Map.of("question", "停住")));
        clients.add(client);
        Event event = client.next(WAIT);
        Grade.check(opened && event != null, what + "没有收到第一片", "收到 event: delta", client.progress());
        Grade.equal(what + "收到的第一片不对", BIG.length(), text(event).length());
    }

    /** 发出请求，然后一个字节也不读。 */
    private void stall(String question) throws IOException {
        byte[] body = json.writeValueAsBytes(Map.of("question", question));
        Socket socket = new Socket();
        stalled.add(socket);
        socket.setReceiveBufferSize(4096);
        socket.connect(new InetSocketAddress("127.0.0.1", port), (int) WAIT.toMillis());
        socket.getOutputStream()
                .write(("POST /api/chat HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\nContent-Length: "
                                + body.length + "\r\n\r\n")
                        .getBytes(StandardCharsets.US_ASCII));
        socket.getOutputStream().write(body);
    }

    @Test
    @DisplayName("客户端停住不读：内容不会都堆在内存里，写的时限到了就断开，并停止生成")
    void writeLimit() throws Exception {
        AbstractProtocol<?> protocol = (AbstractProtocol<?>) ((TomcatWebServer) application.getWebServer())
                .getTomcat()
                .getConnector()
                .getProtocolHandler();
        int limit = protocol.getConnectionTimeout();
        Grade.check(
                limit > 0 && limit <= LONGEST_WRITE.toMillis(),
                "往停住的客户端写，要等很久才放弃。这段时间由 server.tomcat.connection-timeout 决定",
                "大于 0、不超过 " + LONGEST_WRITE.toSeconds() + " 秒，如 10s",
                limit <= 0 ? "没有时限，会一直等下去" : limit / 1000.0 + " 秒" + (limit == 60_000 ? "，是 Tomcat 的默认值" : ""));
        FakeStream stream = model.prepare("不收");
        for (int i = 0; i < PLENTY; i++) stream.give(BIG);
        // 不真等那么久：只对这之后新建的连接生效
        protocol.setConnectionTimeout(500);
        try {
            stall("不收");
            boolean closed = stream.closed.await(WAIT.toMillis(), TimeUnit.MILLISECONDS);
            Grade.check(
                    stream.taken.get() < PLENTY,
                    "客户端停住不读，模型给出的 " + PLENTY + " 片却都取了出来，堆在内存里。收得慢时，就不要再向模型要",
                    "放内容的队列有上限，装满就停下来等，如 new ArrayBlockingQueue<>(64)",
                    "取出了 " + stream.taken.get() + " 片");
            Grade.check(
                    closed,
                    "客户端停住不读，写的时限早就到了，模型的流还没有关闭。判题把时限临时改成了 0.5 秒",
                    "写不出去时 send 会抛出异常，这时调用 TokenStream 的 close",
                    "3 秒后流还开着" + Crashes.describe());
        } finally {
            protocol.setConnectionTimeout(limit);
        }
    }

    @Test
    @DisplayName("模型一开始就连不上，返回 502；说到一半出错，不管是哪种异常，都发一条 error 事件再结束")
    void modelFails() throws Exception {
        model.prepare("连不上").refuse = true;
        JsonNode refused = errorOf("模型连不上", "{\"question\":\"连不上\"}", 502);
        Grade.equal("模型连不上，error.code 不对", "upstream_error", refused.path("code").asText());
        noLeak("模型连不上", refused);

        breaksHalfway("模型说到一半抛出 ModelException", "说到一半", FakeStream.FAIL, "upstream_error");
        breaksHalfway("模型说到一半抛出 IllegalArgumentException", "没想到", FakeStream.CRASH, "internal_error");
    }

    private void breaksHalfway(String what, String question, String how, String code) throws Exception {
        FakeStream stream = model.prepare(question);
        stream.give("前半句");
        stream.give(how);
        SseClient client = ask(question);
        List<Event> events = client.awaitEnd(what);
        List<String> names = events.stream().map(Event::name).toList();
        Grade.check(
                names.equals(List.of("delta", "error")),
                what + "，客户端收到的事件不对",
                "delta，error",
                String.join("，", names) + Crashes.describe());
        JsonNode error = errorIn(what + "，error 事件的 data", events.getLast().data);
        Grade.equal(what + "，error.code 不对", code, error.path("code").asText());
        noLeak(what, error);
    }

    private static void noLeak(String what, JsonNode error) {
        Grade.check(
                !error.toString().contains(LEAK),
                what + "，把模型服务的内网地址发给了客户端",
                "一句自己写的说明，异常原文只写进日志",
                error.toString());
    }

    @Test
    @DisplayName("客户端断开后停止生成，关闭模型的流")
    void disconnect() throws Exception {
        FakeStream stream = model.prepare("断开");
        stream.give("第一片");
        SseClient client = ask("断开");
        Grade.check(client.next(WAIT) != null, "第一片没有发出来，没法检查断开", "先收到第一片", client.progress());
        client.close();
        stream.flood();
        boolean closed = stream.closed.await(WAIT.toMillis(), TimeUnit.MILLISECONDS);
        Grade.check(
                closed,
                "客户端已经断开，模型的流没有关闭，还在花钱生成没有人看的内容",
                "发现写不出去以后，调用 TokenStream 的 close",
                "3 秒后流还开着，断开以后又取了 " + (stream.taken.get() - 1) + " 片");
    }

    @Test
    @DisplayName("模型迟迟没有新内容时按 chat.heartbeat 发心跳；这时客户端断开，也会停止等待模型")
    void heartbeat() throws Exception {
        FakeStream stream = model.prepare("想很久");
        SseClient client = ask("想很久");
        for (int i = 1; i <= 2; i++) {
            Grade.check(
                    client.comments.tryAcquire(WAIT.toMillis(), TimeUnit.MILLISECONDS),
                    "模型一直没有新内容，第 " + i + " 次心跳没有发出来。判题把 chat.heartbeat 设成了 200 毫秒",
                    "每隔 chat.heartbeat 发一行冒号开头的注释，如 : ping",
                    "3 秒内没有收到注释；" + client.progress());
        }
        stream.give("想好了");
        Event event = client.next(WAIT);
        Grade.equal("发过心跳以后，模型给出的内容没有收到", "想好了", event == null ? "没有收到" : text(event));
        client.close();
        Grade.check(
                stream.closed.await(WAIT.toMillis(), TimeUnit.MILLISECONDS),
                "模型还在想，客户端就断开了，服务端一直等着模型",
                "下一次心跳写不出去时发现断开，关闭模型的流",
                "3 秒后流还开着");
    }

    @Test
    @DisplayName("生成超过 chat.timeout 时，发一条 error 事件再结束，并停止生成；模型卡死、关不掉时也一样")
    void timeout() throws Exception {
        FakeStream stream = model.prepare("说不完");
        stream.give("第一片");
        FakeStream frozen = model.prepare("卡死");
        frozen.give("第一片");
        frozen.give(FakeStream.FREEZE);
        long started = System.nanoTime();
        // 两个对话同时开始，只等一遍时限
        SseClient client = ask("说不完");
        SseClient stuck = ask("卡死");
        List<Event> events = client.awaitEnd("chat.timeout 设成 4 秒，模型给出一片后一直不说完");
        Duration used = Duration.ofNanos(System.nanoTime() - started);
        Grade.equal(
                "超过总时限后，客户端收到的事件不对",
                List.of("delta", "error"),
                events.stream().map(Event::name).toList());
        JsonNode error = errorIn("超过总时限，error 事件的 data", events.getLast().data);
        Grade.equal("超过总时限，error.code 不对", "timeout", error.path("code").asText());
        Grade.check(used.toMillis() >= 3900, "还没到总时限就停了", "4 秒后停止", used.toMillis() + " 毫秒");
        Grade.check(
                stream.closed.await(WAIT.toMillis(), TimeUnit.MILLISECONDS),
                "响应已经结束，模型的流没有关闭，还在继续生成",
                "调用 TokenStream 的 close",
                "3 秒后流还开着");

        String when = "模型给出一片后卡死，关掉流、中断线程都没有反应，chat.timeout 到了";
        List<Event> last = stuck.awaitEnd(when);
        Grade.equal(when + "，客户端收到的事件不对", List.of("delta", "error"), last.stream().map(Event::name).toList());
        JsonNode reason = errorIn(when + "，error 事件的 data", last.getLast().data);
        Grade.equal(when + "，error.code 不对", "timeout", reason.path("code").asText());
    }

    @Test
    @DisplayName("只用 application.yml 里的配置，应用能启动；chat.heartbeat 和 chat.timeout 都写了")
    void ownConfiguration() {
        SpringApplication application = new SpringApplication(ChatApplication.class);
        application.setBannerMode(Banner.Mode.OFF);
        application.setRegisterShutdownHook(false);
        String[] args = {"--server.port=0", "--server.address=127.0.0.1", "--logging.level.root=off"};
        try (ConfigurableApplicationContext app = application.run(args)) {
            for (String key : List.of("chat.heartbeat", "chat.timeout")) {
                Duration value = Grade.doesNotThrow(
                        key + " 的值转不成一段时间", () -> app.getEnvironment().getProperty(key, Duration.class));
                Grade.check(value != null, "application.yml 里没有 " + key, "像 15s、5m 这样的一段时间", "没有这一项");
            }
        } catch (GradeFailure e) {
            throw e;
        } catch (RuntimeException e) {
            throw Grade.failure(
                    "别的要求判题时换过 chat.heartbeat 和 chat.timeout。不换，直接用 application.yml 里的值，应用起不来",
                    "应用正常启动",
                    startupProblem(e));
        }
    }

    /** 哪一项配置、写在第几行，再加上最里层的异常，也就是日志里最后一个 Caused by。 */
    private static String startupProblem(Throwable thrown) {
        List<String> lines = new ArrayList<>();
        Throwable cause = thrown;
        BindException binding = null;
        for (Throwable next = thrown; next != null; next = next.getCause()) {
            cause = next;
            if (next instanceof BindException found) binding = found;
        }
        String file = System.getenv().getOrDefault("MLL_JUDGE_DISPLAY", "") + "src/main/resources/";
        if (cause instanceof BindValidationException invalid) {
            for (ObjectError error : invalid.getValidationErrors()) {
                if (!(error instanceof FieldError field)) continue;
                Object value = field.getRejectedValue();
                String where = place(file, Origin.from(field));
                String key = invalid.getValidationErrors().getName() + "." + field.getField();
                lines.add(where + "：" + (value == null
                        ? "没有 " + key + " 这一项"
                        : key + " 的值是 " + value + "，要求 " + field.getDefaultMessage()));
            }
        } else if (binding != null && binding.getProperty() != null) {
            lines.add(place(file, binding.getProperty().getOrigin()) + "：" + binding.getName() + " 的值「" + binding.getProperty().getValue() + "」不对");
        }
        // 校验器列出的错误码很长，会把后面的原因挤掉
        String text = cause.toString().replaceAll("; codes \\[.*]; default message", "; default message");
        lines.add("Caused by: " + shorten(text));
        return String.join("\n", lines);
    }

    private static String place(String folder, Origin origin) {
        Origin from = origin;
        while (from instanceof PropertySourceOrigin wrapped) from = wrapped.getOrigin();
        if (!(from instanceof TextResourceOrigin text)) return folder + "application.yml";
        return folder + text.getResource().getFilename()
                + (text.getLocation() == null ? "" : " 第 " + (text.getLocation().getLine() + 1) + " 行");
    }

    // ---- 客户端 ----

    private URI uri(String path) {
        return URI.create("http://127.0.0.1:" + port + path);
    }

    private HttpRequest.Builder post(String body) {
        return HttpRequest.newBuilder(uri("/api/chat"))
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(body));
    }

    private SseClient ask(String question) throws JsonProcessingException {
        SseClient client = new SseClient(json.writeValueAsString(Map.of("question", question)));
        clients.add(client);
        return client;
    }

    private String text(Event event) {
        try {
            JsonNode text = json.readTree(event.data).path("text");
            if (event.name.equals("delta") && text.isTextual()) return text.asText();
        } catch (JsonProcessingException e) {
            // 下面统一说明
        }
        throw Grade.failure(
                "事件不是约定的格式", "event: delta，data: {\"text\":\"…\"}", "event: " + event.name + "，data: " + event.data);
    }

    private static String shorten(String text) {
        return text.length() > 300 ? text.substring(0, 300) + "…" : text;
    }

    record Event(String name, String data) {}

    /** 在自己的线程里读响应，收到一条事件就放进队列；不管服务端怎么写，用例都不会卡住。 */
    private final class SseClient {
        final BlockingQueue<Event> events = new LinkedBlockingQueue<>();
        final Semaphore comments = new Semaphore(0);
        final CountDownLatch ended = new CountDownLatch(1);
        final Thread reader;
        volatile int status = 0;
        volatile HttpResponse<InputStream> response;
        volatile int received = 0;

        SseClient(String body) {
            HttpRequest request = post(body).header("Accept", "text/event-stream").build();
            reader = Thread.ofVirtual().start(() -> read(request));
        }

        private void read(HttpRequest request) {
            try {
                response = http.send(request, HttpResponse.BodyHandlers.ofInputStream());
                status = response.statusCode();
                BufferedReader lines = new BufferedReader(new InputStreamReader(response.body(), StandardCharsets.UTF_8));
                String name = "message";
                StringBuilder data = new StringBuilder();
                for (String line = lines.readLine(); line != null; line = lines.readLine()) {
                    if (line.isEmpty()) {
                        if (!data.isEmpty()) {
                            received++;
                            events.add(new Event(name, data.substring(0, data.length() - 1)));
                        }
                        name = "message";
                        data.setLength(0);
                    } else if (line.startsWith(":")) {
                        comments.release();
                    } else {
                        int colon = line.indexOf(':');
                        String field = colon < 0 ? line : line.substring(0, colon);
                        String value = colon < 0 ? "" : line.substring(colon + 1);
                        if (value.startsWith(" ")) value = value.substring(1);
                        if (field.equals("event")) name = value;
                        if (field.equals("data")) data.append(value).append('\n');
                    }
                }
            } catch (IOException | InterruptedException e) {
                // 连接断开：用例会从没收到的事件看出来
            } finally {
                ended.countDown();
            }
        }

        Event next(Duration limit) throws InterruptedException {
            return events.poll(limit.toNanos(), TimeUnit.NANOSECONDS);
        }

        List<Event> awaitEnd(String when) throws InterruptedException {
            // 比 chat.timeout 长，总时限那条用例要等到它
            long deadline = System.nanoTime() + Duration.ofSeconds(8).toNanos();
            boolean crashed = false;
            boolean done = false;
            while (!done && System.nanoTime() < deadline) {
                // 后台线程已经出错，再给 1 秒，不用等满
                if (!crashed && Crashes.any()) {
                    crashed = true;
                    deadline = Math.min(deadline, System.nanoTime() + Duration.ofSeconds(1).toNanos());
                }
                done = ended.await(50, TimeUnit.MILLISECONDS);
            }
            Grade.check(done, when + "，响应一直没有结束，页面会一直转圈", "发完最后一条事件就结束响应", "一直没有结束；" + progress());
            return new ArrayList<>(events);
        }

        String header(String name) {
            return response == null ? "没有" : response.headers().firstValue(name).orElse("没有");
        }

        String progress() {
            if (status == 0) return "连响应头都没有收到" + Crashes.describe();
            return "状态码 " + status + "，共收到 " + received + " 条事件" + (ended.getCount() == 0 ? "，响应已经结束" : "")
                    + Crashes.describe();
        }

        void close() {
            HttpResponse<InputStream> now = response;
            try {
                if (now != null) now.body().close();
            } catch (IOException e) {
                // 已经断开
            }
            reader.interrupt();
        }
    }

    // ---- 由用例控制进度的模型 ----

    /** 练习没有自己定时限时，把容器默认的 30 秒缩短，不用等那么久。 */
    static class ShortAsyncTimeout implements ApplicationContextInitializer<ConfigurableApplicationContext> {
        @Override
        public void initialize(ConfigurableApplicationContext context) {
            // 放在最后：练习的 application.yml 里写了就用它的
            context.getEnvironment()
                    .getPropertySources()
                    .addLast(new MapPropertySource("judge", Map.of("spring.mvc.async.request-timeout", "1s")));
        }
    }

    @TestConfiguration
    static class ProbeConfiguration {
        /** 在 Tomcat 里回答，不经过练习的任何代码。 */
        @Bean
        WebServerFactoryCustomizer<TomcatServletWebServerFactory> probe() {
            return factory -> factory.addEngineValves(new ValveBase(true) {
                @Override
                public void invoke(Request request, Response response) throws IOException, ServletException {
                    if (request.getDecodedRequestURI().equals(PROBE)) response.getWriter().write(MARK);
                    else getNext().invoke(request, response);
                }
            });
        }

        @Bean
        static Crashes crashes() {
            return new Crashes();
        }

        @Bean
        SlowReturn slowReturn() {
            return new SlowReturn();
        }

        @Bean
        FailingFilter failingFilter() {
            return new FailingFilter();
        }
    }

    /** 控制器返回以后、emitter 接上连接之前，停一小会儿。机器忙的时候本来就会这样。 */
    static final class SlowReturn implements WebMvcConfigurer, DeferredResultProcessingInterceptor {
        static volatile long millis = 0;

        @Override
        public void configureAsyncSupport(AsyncSupportConfigurer configurer) {
            configurer.registerDeferredResultInterceptors(this);
        }

        @Override
        public <T> void beforeConcurrentHandling(NativeWebRequest request, DeferredResult<T> result)
                throws InterruptedException {
            if (millis > 0) Thread.sleep(millis);
        }
    }

    static final class FailingFilter extends OncePerRequestFilter {
        @Override
        protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
                throws ServletException, IOException {
            if (request.getRequestURI().equals(FILTER_FAILS)) throw new IllegalStateException("connect to " + LEAK + " refused");
            chain.doFilter(request, response);
        }
    }

    @TestConfiguration
    static class FakeModelConfiguration {
        @Bean
        @Primary
        FakeModel fakeModel() {
            return new FakeModel();
        }
    }

    static final class FakeModel implements ChatModel {
        final Map<String, FakeStream> streams = new ConcurrentHashMap<>();
        final AtomicInteger opened = new AtomicInteger();
        /** 很多个一样的问题同时来，每个都要一个新的流。 */
        volatile Supplier<FakeStream> many;
        final Queue<FakeStream> crowd = new ConcurrentLinkedQueue<>();

        FakeStream prepare(String question) {
            FakeStream stream = new FakeStream();
            streams.put(question, stream);
            return stream;
        }

        @Override
        public TokenStream open(String question) {
            opened.incrementAndGet();
            if (many != null && "停住".equals(question)) {
                FakeStream stream = many.get();
                crowd.add(stream);
                return stream;
            }
            FakeStream stream = question == null ? null : streams.get(question);
            if (stream == null || stream.refuse) throw new ModelException("connect to " + LEAK + ":8000 refused");
            if (stream.broken) throw new IllegalStateException("connect to " + LEAK + ":8000 refused");
            return stream;
        }
    }

    static final class FakeStream implements TokenStream {
        private static final String END = new String("END");
        static final String FAIL = new String("FAIL");
        static final String CRASH = new String("CRASH");
        static final String FREEZE = new String("FREEZE");
        private static final String WAKE = new String("WAKE");

        final BlockingQueue<String> script = new LinkedBlockingQueue<>();
        final CountDownLatch closed = new CountDownLatch(1);
        final AtomicInteger taken = new AtomicInteger();
        final CountDownLatch thawed = new CountDownLatch(1);
        volatile boolean refuse;
        volatile boolean broken;
        private volatile boolean endless;
        /** 脚本用完以后，隔一小会儿再给一片这个。 */
        volatile String then;

        void give(String token) {
            script.add(token);
        }

        void end() {
            script.add(END);
        }

        /** 从现在起一直有新内容，直到流被关闭。 */
        void flood() {
            endless = true;
            script.add(WAKE);
        }

        @Override
        @SuppressWarnings("StringEquality")
        public String next() {
            try {
                while (true) {
                    if (closed.getCount() == 0) throw new ModelException("流已经关闭");
                    String token;
                    if (endless && script.isEmpty()) {
                        token = "很多字".repeat(20);
                    } else if (then != null) {
                        token = script.poll(10, TimeUnit.MILLISECONDS);
                        if (token == null) token = then;
                    } else {
                        token = script.take();
                    }
                    if (token == WAKE) continue;
                    if (token == END) return null;
                    if (token == FAIL) throw new ModelException("upstream reset by " + LEAK + ":8000");
                    if (token == CRASH) throw new IllegalArgumentException("bad chunk from " + LEAK);
                    if (token == FREEZE) {
                        waitUntilThawed();
                        continue;
                    }
                    taken.incrementAndGet();
                    return token;
                }
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new ModelException("等待时被中断");
            }
        }

        /** 不理会 close 和中断，用例结束才醒。 */
        private void waitUntilThawed() {
            while (true) {
                try {
                    thawed.await();
                    return;
                } catch (InterruptedException e) {
                    // 装作没听见
                }
            }
        }

        @Override
        public void close() {
            closed.countDown();
            script.add(WAKE);
        }
    }
}
