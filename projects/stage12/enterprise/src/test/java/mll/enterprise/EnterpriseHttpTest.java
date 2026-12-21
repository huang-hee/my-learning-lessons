package mll.enterprise;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.sql.DriverManager;
import java.time.Clock;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.fail;

final class EnterpriseHttpTest {
  private static final ObjectMapper JSON = Main.json();
  private static final String WORKSPACE = "workspace";
  private static final String TOKEN = "test-internal-token";
  private static final String TRACE_ID = "0123456789abcdef0123456789abcdef";
  private static final String OVERVIEW = "/v1/enterprise?workspaceId=" + WORKSPACE;
  private static final String CONNECT = "/v1/enterprise/connect";
  private static final String RECEIPTS = "/v1/enterprise/receipts";
  private static final List<String> ADMIN = List.of("runs:read", "runs:write", "approvals:write");
  private static final String CONNECT_BODY = "{\"workspaceId\": \"workspace\"}";
  private static final String REPLAY_BODY = "{\"workspaceId\": \"workspace\", \"deliveryId\": \"%s\"}";

  @TempDir Path directory;

  @Test
  void routesIsolateOwnerAndPreserveCommandsAcrossOperations() throws Exception {
    try (var service = new Service(null)) {
      assertEquals(200, service.send("/healthz", null, null, null, null).statusCode());
      assertEquals(403, service.send(OVERVIEW, null, null, null, null).statusCode());
      assertEquals(403, service.send(OVERVIEW, null, null, " ", TOKEN).statusCode());
      assertEquals(403, service.send(OVERVIEW, null, null, encode("null"), TOKEN).statusCode());
      assertEquals(400, service.admin(OVERVIEW + "&workspaceId=another", null, null).statusCode());
      assertTrue(json(service.admin(OVERVIEW, null, null)).get("connector").isNull());

      assertEquals(400, service.admin(CONNECT, CONNECT_BODY, null).statusCode());
      assertEquals(400, service.admin(CONNECT, "{\"workspaceId\":\"x\",\"workspaceId\":\"y\"}", "bad-body")
          .statusCode());
      assertEquals(403, service.send(CONNECT, CONNECT_BODY, "connect", context("tenant", "user", List.of("runs:read"),
          "request"), TOKEN).statusCode());
      assertEquals(409, service.admin(RECEIPTS, createBody("run-one", "APPROVED", "normal"), "sample").statusCode());
      JsonNode connector = json(service.admin(CONNECT, CONNECT_BODY, "connect")).get("connector");
      assertEquals("华东审批中心", connector.get("name").asText());
      assertEquals(connector, json(service.admin(CONNECT, CONNECT_BODY, "connect again")).get("connector"));

      String body = createBody("run-one", "APPROVED", "normal");
      var conflictingOperation = service.admin(RECEIPTS, body, "connect");
      assertEquals(409, conflictingOperation.statusCode());
      assertEquals("幂等键已用于另一条请求", json(conflictingOperation).get("message").asText());
      String key = "work order " + "x".repeat(244);
      assertEquals(255, key.length());
      var first = service.admin(RECEIPTS, body, key);
      assertEquals(201, first.statusCode());
      JsonNode receipt = json(first).get("receipt");
      assertEquals("INC-123", receipt.get("externalId").asText());
      assertEquals("CRM-042", receipt.get("customerId").asText());
      assertEquals(TRACE_ID, receipt.get("traceId").asText());
      assertEquals("request-admin", receipt.at("/deliveries/0/requestId").asText());
      assertFalse(receipt.has("localStatus"));
      assertFalse(receipt.has("audit"));

      var same = service.admin(RECEIPTS, body, key);
      assertEquals(200, same.statusCode());
      assertEquals(receipt, json(same).get("receipt"));
      assertEquals(409, service.admin(RECEIPTS, body, "another-key").statusCode());
      var changed = service.admin(RECEIPTS, createBody("run-one", "REJECTED", "normal"), key);
      assertEquals(409, changed.statusCode());
      assertEquals("幂等键已用于另一条请求", json(changed).get("message").asText());

      String eventId = receipt.get("eventId").asText();
      String deliveryId = receipt.at("/deliveries/0/deliveryId").asText();
      String replay = RECEIPTS + "/" + eventId + "/replay";
      assertEquals(409, service.admin(replay, REPLAY_BODY.formatted(deliveryId), "pending").statusCode());

      // 即使工作区 ID 和命令键恰好相同，租户或主体不同也看不到回执。
      for (String other : List.of(context("another", "user", ADMIN, "request"),
          context("tenant", "another", ADMIN, "request"))) {
        var foreign = json(service.send(OVERVIEW, null, null, other, TOKEN));
        assertTrue(foreign.get("connector").isNull());
        assertTrue(foreign.get("receipts").isEmpty());
        assertEquals(404, service.send(replay, REPLAY_BODY.formatted(deliveryId), "pending", other, TOKEN).statusCode());
        assertEquals(200, service.send(CONNECT, CONNECT_BODY, "connect", other, TOKEN).statusCode());
        assertEquals(201, service.send(RECEIPTS, body, key, other, TOKEN).statusCode());
      }
      assertEquals(1, json(service.admin(OVERVIEW, null, null)).get("receipts").size());
      assertTrue(json(service.admin("/v1/enterprise?workspaceId=another", null, null)).get("receipts").isEmpty());
    }
  }

  @Test
  void acceptsAdditionalLongScopesAndChecksOnlyExactPermissions() throws Exception {
    try (var service = new Service(null)) {
      service.admin(CONNECT, CONNECT_BODY, "connect");
      assertEquals(201, service.admin(RECEIPTS, createBody(null, "APPROVED", "normal"), "sample").statusCode());
      String custom = "custom:" + "a".repeat(122);
      assertEquals(129, custom.length());
      String reader = context("tenant", "user", List.of("runs:read", custom), "request");
      var visible = service.send(OVERVIEW, null, null, reader, TOKEN);
      assertEquals(200, visible.statusCode());
      assertEquals(1, json(visible).get("receipts").size());
      assertEquals(403, service.send(RECEIPTS, createBody(null, "APPROVED", "normal"), "readonly", reader, TOKEN)
          .statusCode());

      String similar = context("tenant", "user", List.of("runs:read:" + custom), "request");
      assertEquals(403, service.send(OVERVIEW, null, null, similar, TOKEN).statusCode());
      String invalid = context("tenant", "user", List.of("runs:read", " "), "request");
      assertEquals(403, service.send(OVERVIEW, null, null, invalid, TOKEN).statusCode());
      String anotherTenant = context("another-tenant", "user", List.of("runs:read", custom), "request");
      String anotherSubject = context("tenant", "another-user", List.of("runs:read", custom), "request");
      for (String context : List.of(anotherTenant, anotherSubject)) {
        var hidden = service.send(OVERVIEW, null, null, context, TOKEN);
        assertEquals(200, hidden.statusCode());
        assertTrue(json(hidden).get("receipts").isEmpty());
      }
    }
  }

  @Test
  void optionalTraceMetadataDoesNotRejectAValidIdentity() throws Exception {
    try (var service = new Service(null)) {
      service.admin(CONNECT, CONNECT_BODY, "connect");
      ObjectNode context = JSON.valueToTree(contextFields("tenant", "user", ADMIN, "request"));
      for (String traceparent : List.of("x".repeat(300), "00-" + TRACE_ID + "-0000000000000000-01")) {
        context.put("traceparent", traceparent);
        var created = service.send(RECEIPTS, createBody(null, "APPROVED", "normal"), traceparent.length() + " key",
            encode(context.toString()), TOKEN);
        assertEquals(201, created.statusCode());
        String traceId = json(created).at("/receipt/traceId").asText();
        assertTrue(traceId.matches("[a-f0-9]{32}"));
        assertNotEquals(TRACE_ID, traceId);
      }
    }
  }

  @Test
  void concurrentCreateProducesOneReceiptAndOneOutboxEntry() throws Exception {
    try (var service = new Service(null)) {
      service.admin(CONNECT, CONNECT_BODY, "connect");
      var pending = new ArrayList<CompletableFuture<HttpResponse<String>>>();
      for (int index = 0; index < 8; index++) {
        pending.add(service.client.sendAsync(service.request(RECEIPTS, createBody(null, "APPROVED", "normal"),
            "same example", context("tenant", "user", ADMIN, "request " + index), TOKEN),
            HttpResponse.BodyHandlers.ofString()));
      }
      var responses = pending.stream().map(CompletableFuture::join).toList();
      assertEquals(1, responses.stream().filter(response -> response.statusCode() == 201).count());
      assertEquals(7, responses.stream().filter(response -> response.statusCode() == 200).count());
      JsonNode receipts = json(service.admin(OVERVIEW, null, null)).get("receipts");
      assertEquals(1, receipts.size());
      assertEquals(1, receipts.get(0).get("deliveries").size());
      assertEquals("INC-123", receipts.at("/0/externalId").asText());
      var separate = service.admin(RECEIPTS, createBody(null, "REJECTED", "normal"), "new example");
      assertEquals(201, separate.statusCode());
      assertEquals("INC-124", json(separate).at("/receipt/externalId").asText());
    }
  }

  @Test
  void recoversExternalCommitWhenLocalReceiptAndOutboxTransactionFails() throws Exception {
    String body = createBody("a-run", "APPROVED", "always_fail");
    try (var service = new Service(null)) {
      service.admin(CONNECT, CONNECT_BODY, "connect");
      execute("""
          CREATE TRIGGER break_outbox BEFORE INSERT ON deliveries
          BEGIN SELECT RAISE(ABORT, '模拟投递落库失败'); END
          """);
      assertEquals(503, service.admin(RECEIPTS, body, "failed-commit").statusCode());
      assertTrue(json(service.admin(OVERVIEW, null, null)).get("receipts").isEmpty());
    }

    execute("DROP TRIGGER break_outbox");
    try (var restarted = new Service(null)) {
      assertEquals(409, restarted.admin(RECEIPTS, createBody("a-run", "APPROVED", "normal"), "failed-commit")
          .statusCode());
      assertEquals(409, restarted.admin(RECEIPTS, body, "different-key").statusCode());
      var resumed = restarted.send(RECEIPTS, body, "failed-commit",
          context("tenant", "user", ADMIN, "request-after-restart"), TOKEN);
      assertEquals(201, resumed.statusCode());
      JsonNode receipt = json(resumed).get("receipt");
      assertEquals("INC-123", receipt.get("externalId").asText());
      assertEquals("request-admin", receipt.at("/deliveries/0/requestId").asText());
      assertEquals(1, receipt.get("deliveries").size());
      assertEquals(200, restarted.admin(RECEIPTS, body, "failed-commit").statusCode());
    }
  }

  @Test
  void restartsOutboxThenReplaysOnlyCurrentDeadLetter() throws Exception {
    HttpServer receiver = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    receiver.createContext("/v1/webhooks/enterprise", exchange -> {
      try (exchange) {
        JsonNode incoming = JSON.readTree(exchange.getRequestBody());
        exchange.sendResponseHeaders(incoming.get("round").asInt() == 1 ? 503 : 200, -1);
      }
    });
    receiver.start();
    String eventId;
    String firstDelivery;
    URI webhookUrl = URI.create("http://127.0.0.1:" + receiver.getAddress().getPort() + "/v1/webhooks/enterprise");
    try {
      try (var service = new Service(webhookUrl)) {
        service.admin(CONNECT, CONNECT_BODY, "connect");
        var created = service.admin(RECEIPTS, createBody(null, "REJECTED", "always_fail"), "from-example");
        eventId = json(created).at("/receipt/eventId").asText();
        firstDelivery = json(created).at("/receipt/deliveries/0/deliveryId").asText();
        assertEquals("pending", json(created).at("/receipt/deliveries/0/status").asText());
        service.waitFor(0, "retry_wait");
      }
      try (var restarted = new Service(webhookUrl)) {
        JsonNode failed = restarted.waitFor(0, "dead_letter");
        assertEquals(3, failed.at("/deliveries/0/attempts").size());
        for (int i = 0; i < 3; i++) {
          assertEquals(i + 1, failed.at("/deliveries/0/attempts/" + i + "/attempt").asInt());
          assertEquals(503, failed.at("/deliveries/0/attempts/" + i + "/httpStatus").asInt());
        }
        String replayPath = RECEIPTS + "/" + eventId + "/replay";
        String replayBody = REPLAY_BODY.formatted(firstDelivery);
        assertEquals(403, restarted.send(replayPath, replayBody, "no-permission",
            context("tenant", "user", List.of("runs:read", "runs:write"), "request"), TOKEN).statusCode());
        assertEquals(200, restarted.admin(replayPath, replayBody, "replay").statusCode());
        assertEquals(200, restarted.admin(replayPath, replayBody, "replay").statusCode());
        assertEquals(409, restarted.admin(replayPath, replayBody, "stale").statusCode());
        JsonNode delivered = restarted.waitFor(1, "delivered");
        assertEquals(failed.at("/deliveries/0"), delivered.at("/deliveries/0"));
        assertEquals(eventId, delivered.get("eventId").asText());
        assertEquals("REJECTED", delivered.get("decision").asText());
        assertEquals(1, delivered.at("/deliveries/1/attempts").size());
        assertNotEquals(firstDelivery, delivered.at("/deliveries/1/deliveryId").asText());
        assertEquals(2, delivered.at("/deliveries/1/round").asInt());
        assertEquals(200, delivered.at("/deliveries/1/attempts/0/httpStatus").asInt());
      }
    } finally {
      receiver.stop(0);
    }
  }

  private void execute(String statement) throws Exception {
    try (var connection = DriverManager.getConnection("jdbc:sqlite:" + directory.resolve("connector.sqlite"));
         var sql = connection.createStatement()) {
      sql.execute(statement);
    }
  }

  private final class Service implements AutoCloseable {
    private final EnterpriseStore store = new EnterpriseStore(directory.resolve("connector.sqlite"), JSON);
    private final SimulatedEnterprise mock = new SimulatedEnterprise(directory.resolve("mock.sqlite"));
    private final EnterpriseHttp http = new EnterpriseHttp(0, TOKEN, store, mock.client(), JSON, Clock.systemUTC());
    private final HttpClient client = HttpClient.newHttpClient();
    private final WebhookDispatcher dispatcher;

    Service(URI webhook) throws Exception {
      dispatcher = webhook == null ? null : new WebhookDispatcher(store, JSON, webhook, "test-webhook");
      if (dispatcher != null) dispatcher.start();
      http.start();
    }

    HttpRequest request(String path, String body, String key, String context, String token) {
      var builder = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + http.port() + path))
          .timeout(Duration.ofSeconds(5));
      if (body != null) {
        builder.header("Content-Type", "application/json").POST(HttpRequest.BodyPublishers.ofString(body));
      }
      if (key != null) builder.header("Idempotency-Key", key);
      if (context != null) builder.header("x-edge-context", context);
      if (token != null) builder.header("x-enterprise-token", token);
      return builder.build();
    }

    HttpResponse<String> send(String path, String body, String key, String context, String token) throws Exception {
      return client.send(request(path, body, key, context, token), HttpResponse.BodyHandlers.ofString());
    }

    HttpResponse<String> admin(String path, String body, String key) throws Exception {
      return send(path, body, key, context("tenant", "user", ADMIN, "request-admin"), TOKEN);
    }

    JsonNode waitFor(int delivery, String status) throws Exception {
      long deadline = System.nanoTime() + Duration.ofSeconds(8).toNanos();
      JsonNode receipt;
      do {
        receipt = json(admin(OVERVIEW, null, null)).at("/receipts/0");
        if (status.equals(receipt.at("/deliveries/" + delivery + "/status").asText())) return receipt;
        Thread.sleep(50);
      } while (System.nanoTime() < deadline);
      return fail("未收到投递状态 " + status + "，当前回执 " + receipt);
    }

    @Override
    public void close() throws Exception {
      try (store; mock; dispatcher; http; client) {
        // 顺序与主程序一致，先停止 HTTP 与投递线程，再关闭数据库。
      }
    }
  }

  private static JsonNode json(HttpResponse<String> response) throws Exception {
    return JSON.readTree(response.body());
  }

  private static String context(String tenant, String subject, List<String> scopes, String request) throws Exception {
    return encode(JSON.writeValueAsString(contextFields(tenant, subject, scopes, request)));
  }

  private static Map<String, Object> contextFields(String tenant, String subject, List<String> scopes, String request) {
    return Map.of("requestId", request, "tenantId", tenant, "subjectId", subject, "scopes", scopes,
        "traceparent", "00-" + TRACE_ID + "-0123456789abcdef-01");
  }

  private static String encode(String value) {
    return Base64.getUrlEncoder().withoutPadding().encodeToString(value.getBytes(StandardCharsets.UTF_8));
  }

  private static String createBody(String runId, String decision, String scenario) {
    return JSON.createObjectNode().put("workspaceId", WORKSPACE).put("runId", runId)
        .put("decision", decision).put("scenario", scenario).put("ticketId", EnterpriseModels.EXAMPLE_TICKET)
        .put("title", EnterpriseModels.EXAMPLE_TITLE).toString();
  }
}
