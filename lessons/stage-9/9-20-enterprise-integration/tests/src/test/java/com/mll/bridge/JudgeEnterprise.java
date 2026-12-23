package com.mll.bridge;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.Executors;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;

/** 判题用的企业审批系统：记下每次调用，按 mode 回答。同一个幂等键永远得到同一个企业单号。 */
final class JudgeEnterprise implements AutoCloseable {
    enum Mode { OK, DOWN, BUSY, SLOW, LOCKED, FORBIDDEN, GATEWAY, LATE, ERROR, REFUSE, HANG, DRIP, CUT, GARBAGE, EMPTY }

    record Call(String key, String authorization, JsonNode body) {}

    private static final ObjectMapper JSON = new ObjectMapper();

    static {
        // JDK 自带的 HttpServer 分两次写响应头和响应体，Linux 上第二次要等对方确认第一次，带内容的回答都慢约 40 毫秒；
        // 打开 nodelay 就不等。JDK 只在第一次用到 HttpServer 时读这个设置，所以要写在建服务之前
        System.setProperty("sun.net.httpserver.nodelay", "true");
    }

    private final HttpServer server;
    private final Map<String, String> numbers = new ConcurrentHashMap<>();
    /** 挂起的请求等在这里，换用例时放走。 */
    private volatile Semaphore released = new Semaphore(0);

    final List<Call> calls = new CopyOnWriteArrayList<>();
    volatile Mode mode = Mode.OK;
    /** 登记这几张时总是按 brokenMode 回答，别的不受影响。 */
    final Set<String> broken = ConcurrentHashMap.newKeySet();
    volatile Mode brokenMode = Mode.ERROR;
    /** 429 和 503 带上的 Retry-After，空的就不带。 */
    volatile String retryAfter = "";
    /** 收到请求、还没回答的时候做的事。 */
    volatile Runnable whileWaiting = () -> {};

    JudgeEnterprise() {
        try {
            server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
        server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
        server.createContext("/api/approvals", this::handle);
        server.start();
    }

    String url() {
        return "http://127.0.0.1:" + server.getAddress().getPort();
    }

    void reset() {
        released.release(1000);
        released = new Semaphore(0);
        calls.clear();
        mode = Mode.OK;
        broken.clear();
        brokenMode = Mode.ERROR;
        retryAfter = "";
        whileWaiting = () -> {};
    }

    private void handle(HttpExchange exchange) throws IOException {
        Semaphore gate = released;
        Mode now = mode;
        try (exchange) {
            String key = String.valueOf(exchange.getRequestHeaders().getFirst("Idempotency-Key"));
            JsonNode body = JSON.readTree(exchange.getRequestBody().readAllBytes());
            calls.add(new Call(key, String.valueOf(exchange.getRequestHeaders().getFirst("Authorization")), body));
            whileWaiting.run();
            String number = numbers.computeIfAbsent(key, any -> "INC-" + (123 + numbers.size()));
            byte[] receipt = JSON.writeValueAsBytes(Map.of(
                    "approvalId", body.path("approvalId").asText(),
                    "externalId", number, "status", "ACCEPTED", "sequence", 1));
            if (broken.contains(body.path("approvalId").asText())) now = brokenMode;
            if (!retryAfter.isEmpty() && (now == Mode.DOWN || now == Mode.BUSY)) {
                exchange.getResponseHeaders().set("Retry-After", retryAfter);
            }
            switch (now) {
                case OK -> send(exchange, 201, receipt);
                case DOWN -> send(exchange, 503, "{}".getBytes(StandardCharsets.UTF_8));
                case BUSY -> send(exchange, 429, "{}".getBytes(StandardCharsets.UTF_8));
                case SLOW -> send(exchange, 408, "{}".getBytes(StandardCharsets.UTF_8));
                case LOCKED -> send(exchange, 401, "{}".getBytes(StandardCharsets.UTF_8));
                case FORBIDDEN -> send(exchange, 403, "{}".getBytes(StandardCharsets.UTF_8));
                case GATEWAY -> send(exchange, 502, "{}".getBytes(StandardCharsets.UTF_8));
                case LATE -> send(exchange, 504, "{}".getBytes(StandardCharsets.UTF_8));
                case ERROR -> send(exchange, 500, "{}".getBytes(StandardCharsets.UTF_8));
                case EMPTY -> send(exchange, 201, "{}".getBytes(StandardCharsets.UTF_8));
                case REFUSE -> send(exchange, 422, "{}".getBytes(StandardCharsets.UTF_8));
                case GARBAGE -> send(exchange, 200, "<html>维护中</html>".getBytes(StandardCharsets.UTF_8));
                case HANG -> gate.tryAcquire(15, TimeUnit.SECONDS);
                case DRIP -> {
                    exchange.sendResponseHeaders(201, receipt.length);
                    exchange.getResponseBody().write(receipt, 0, 5);
                    exchange.getResponseBody().flush();
                    gate.tryAcquire(15, TimeUnit.SECONDS);
                }
                case CUT -> { }
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    private static void send(HttpExchange exchange, int status, byte[] body) throws IOException {
        exchange.getResponseHeaders().set("Content-Type", "application/json");
        exchange.sendResponseHeaders(status, body.length);
        exchange.getResponseBody().write(body);
    }

    @Override
    public void close() {
        reset();
        server.stop(0);
    }
}
