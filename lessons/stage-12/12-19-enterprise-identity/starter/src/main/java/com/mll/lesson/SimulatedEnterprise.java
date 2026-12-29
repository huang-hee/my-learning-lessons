package com.mll.lesson;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** 本机的模拟企业：授权服务器和工单、CRM 接口在同一个端口上。已经写好，示例和你自己的测试都用它。 */
final class SimulatedEnterprise implements AutoCloseable {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final int TOKEN_SECONDS = 300;

    private record Grant(String clientId, String scope) {}

    private record Operation(String clientId, String operationId) {}

    private record Created(String externalId, String content) {}

    private final HttpServer server;
    private final ExecutorService workers = Executors.newVirtualThreadPerTaskExecutor();
    private final Map<String, String> clients;
    private final Map<String, Grant> tokens = new HashMap<>();
    private final Map<Operation, Created> created = new HashMap<>();
    private final List<String> requests = new ArrayList<>();
    private int nextToken = 1;
    private int nextIssue = 123;
    private int nextContact = 42;
    private int outages;

    /** clients：已经登记的应用，编号 → 密钥。 */
    SimulatedEnterprise(Map<String, String> clients) throws IOException {
        this.clients = Map.copyOf(clients);
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.setExecutor(workers);
        server.createContext("/oauth/token", exchange -> answer(exchange, this::token));
        server.createContext("/api/issues", exchange -> answer(exchange, body -> create(exchange, body, "issues:write")));
        server.createContext("/api/contacts", exchange -> answer(exchange, body -> create(exchange, body, "contacts:write")));
        server.start();
    }

    URI baseUrl() {
        return URI.create("http://127.0.0.1:" + server.getAddress().getPort());
    }

    /** 到现在为止收到的请求，令牌只显示序号。 */
    synchronized List<String> requests() {
        return List.copyOf(requests);
    }

    synchronized int createdCount() {
        return created.size();
    }

    /** 管理员撤销了最近发出去的那张令牌。 */
    synchronized void revokeLatestToken() {
        tokens.remove("demo-token-" + (nextToken - 1));
    }

    /** 接下来的 times 次建单返回 503。 */
    synchronized void failNext(int times) {
        outages = times;
    }

    private record Answer(int status, Map<String, ?> body, String challenge) {}

    private interface Handler {
        Answer handle(String body) throws IOException;
    }

    private void answer(HttpExchange exchange, Handler handler) throws IOException {
        try (exchange) {
            String body = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            Answer answer = handler.handle(body.isEmpty() ? authorization(exchange) : authorization(exchange) + "\n" + body);
            byte[] bytes = JSON.writeValueAsBytes(answer.body());
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            if (answer.challenge() != null) {
                exchange.getResponseHeaders().set("WWW-Authenticate", answer.challenge());
            }
            exchange.sendResponseHeaders(answer.status(), bytes.length);
            exchange.getResponseBody().write(bytes);
        }
    }

    private static String authorization(HttpExchange exchange) {
        String header = exchange.getRequestHeaders().getFirst("Authorization");
        return header == null ? "" : header;
    }

    private synchronized Answer token(String request) {
        String[] parts = request.split("\n", 2);
        String clientId = authenticate(parts[0]);
        Map<String, String> form = form(parts.length == 2 ? parts[1] : "");
        String scope = form.getOrDefault("scope", "");
        requests.add("POST /oauth/token " + clientId + " " + scope);
        if (clientId == null) return new Answer(401, Map.of("error", "invalid_client"), "Basic realm=\"enterprise\"");
        if (!"client_credentials".equals(form.get("grant_type"))) {
            return new Answer(400, Map.of("error", "unsupported_grant_type"), null);
        }
        String value = "demo-token-" + nextToken++;
        tokens.put(value, new Grant(clientId, scope));
        return new Answer(200, Map.of("access_token", value, "token_type", "Bearer",
                "expires_in", TOKEN_SECONDS, "scope", scope), null);
    }

    private synchronized Answer create(HttpExchange exchange, String request, String scope) throws IOException {
        String[] parts = request.split("\n", 2);
        String value = parts[0].replaceFirst("^Bearer ", "");
        Grant grant = tokens.get(value);
        var payload = JSON.readTree(parts.length == 2 ? parts[1] : "{}");
        String operationId = payload.path("operationId").asText();
        requests.add("POST " + exchange.getRequestURI().getPath() + " " + value.replace("demo-", "")
                + " operationId=" + operationId.substring(0, Math.min(8, operationId.length())));
        if (grant == null) {
            return new Answer(401, Map.of("error", "invalid_token"), "Bearer realm=\"enterprise\", error=\"invalid_token\"");
        }
        if (!grant.scope().equals(scope)) return new Answer(403, Map.of("error", "insufficient_scope"), null);
        if (outages > 0) {
            outages--;
            return new Answer(503, Map.of("error", "unavailable"), null);
        }
        String content = payload.path("title").asText() + "\n" + payload.path("description").asText();
        var key = new Operation(grant.clientId(), operationId);
        Created before = created.get(key);
        if (before == null) {
            String id = scope.startsWith("issues") ? "INC-" + nextIssue++ : "CRM-" + String.format("%03d", nextContact++);
            before = new Created(id, content);
            created.put(key, before);
        }
        return before.content().equals(content)
                ? new Answer(201, Map.of("externalId", before.externalId()), null)
                : new Answer(409, Map.of("error", "conflict"), null);
    }

    private String authenticate(String header) {
        if (!header.startsWith("Basic ")) return null;
        String[] pair = new String(Base64.getDecoder().decode(header.substring(6)), StandardCharsets.UTF_8).split(":", 2);
        if (pair.length != 2) return null;
        String clientId = URLDecoder.decode(pair[0], StandardCharsets.UTF_8);
        return URLDecoder.decode(pair[1], StandardCharsets.UTF_8).equals(clients.get(clientId)) ? clientId : null;
    }

    private static Map<String, String> form(String body) {
        Map<String, String> fields = new HashMap<>();
        for (String field : body.split("&")) {
            String[] pair = field.split("=", 2);
            if (pair.length == 2) fields.put(pair[0], URLDecoder.decode(pair[1], StandardCharsets.UTF_8));
        }
        return fields;
    }

    @Override
    public void close() {
        server.stop(0);
        workers.close();
    }
}
