package mll.enterprise;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import mll.enterprise.EnterpriseModels.Owner;
import mll.enterprise.EnterpriseModels.Submission;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.sql.SQLException;
import java.time.Clock;
import java.util.Base64;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Pattern;

final class EnterpriseHttp implements AutoCloseable {
  private static final int MAX_BODY_BYTES = 16 * 1024;
  private static final Pattern ID = Pattern.compile("[A-Za-z0-9_-]{1,128}");
  private static final Pattern WORKSPACE_QUERY = Pattern.compile("workspaceId=([A-Za-z0-9_-]{1,128})");
  private static final Pattern REPLAY = Pattern.compile("/v1/enterprise/receipts/([A-Za-z0-9_-]{1,128})/replay");
  private static final Pattern TRACE = Pattern.compile(
      "([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}(-[^\\s]+)?");
  private static final Set<String> DECISIONS = Set.of("APPROVED", "REJECTED");
  private static final Set<String> SCENARIOS = Set.of("normal", "fail_once", "always_fail");

  private final HttpServer server;
  private final ExecutorService executor;
  private final EnterpriseStore store;
  private final ExternalEnterpriseClient client;
  private final ObjectMapper mapper;
  private final Clock clock;
  private final byte[] token;

  EnterpriseHttp(int port, String token, EnterpriseStore store, ExternalEnterpriseClient client,
                 ObjectMapper mapper, Clock clock) throws IOException {
    if (token.isBlank()) throw new IllegalArgumentException("必须设置 ENTERPRISE_INTERNAL_TOKEN");
    this.token = token.getBytes(StandardCharsets.UTF_8);
    this.store = store;
    this.client = client;
    this.mapper = mapper;
    this.clock = clock;
    server = HttpServer.create(new InetSocketAddress("127.0.0.1", port), 0);
    executor = Executors.newVirtualThreadPerTaskExecutor();
    server.setExecutor(executor);
    server.createContext("/", this::handle);
  }

  void start() {
    server.start();
  }

  int port() {
    return server.getAddress().getPort();
  }

  private record Context(String tenantId, String subjectId, String requestId, Set<String> scopes,
                         String traceparent, String idempotencyKey) {
    Owner owner(String workspaceId) {
      return new Owner(tenantId, subjectId, workspaceId);
    }

    void require(String scope) {
      if (!scopes.contains(scope)) throw new EnterpriseProblem(403, "当前身份缺少操作权限");
    }

    String traceId() {
      if (traceparent != null) {
        var match = TRACE.matcher(traceparent);
        if (match.matches() && !match.group(1).equals("ff")
            && (!match.group(1).equals("00") || match.group(4) == null)
            && !match.group(2).equals("0".repeat(32)) && !match.group(3).equals("0".repeat(16))) {
          return match.group(2);
        }
      }
      return UUID.randomUUID().toString().replace("-", "");
    }
  }

  private record Response(int status, Object body) {}

  private void handle(HttpExchange exchange) throws IOException {
    try (exchange) {
      Response response;
      try {
        response = route(exchange);
      } catch (EnterpriseProblem error) {
        response = failure(error.status(), error.getMessage());
      } catch (ExternalEnterpriseClient.Failure error) {
        response = failure(error.status(), error.getMessage());
      } catch (InterruptedException error) {
        Thread.currentThread().interrupt();
        response = failure(503, "企业连接器正在关闭");
      } catch (IOException error) {
        response = failure(503, "企业审批服务暂时不可用");
      } catch (SQLException error) {
        System.err.println("企业连接器数据库暂时不可用");
        response = failure(503, "企业连接器暂时无法保存数据");
      }
      byte[] bytes = mapper.writeValueAsBytes(response.body());
      exchange.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
      exchange.getResponseHeaders().set("Cache-Control", "no-store");
      exchange.sendResponseHeaders(response.status(), bytes.length);
      exchange.getResponseBody().write(bytes);
    }
  }

  private Response route(HttpExchange request) throws SQLException, IOException, InterruptedException {
    String method = request.getRequestMethod();
    String path = request.getRequestURI().getRawPath();
    if (method.equals("GET") && path.equals("/healthz")) return new Response(200, Map.of("ok", true));

    Context context = context(request);
    context.require("runs:read");
    if (method.equals("GET") && path.equals("/v1/enterprise")) {
      String query = request.getRequestURI().getRawQuery();
      if (query == null) throw invalid("workspaceId");
      var match = WORKSPACE_QUERY.matcher(query);
      if (!match.matches()) throw invalid("workspaceId");
      return new Response(200, store.overview(context.owner(match.group(1))));
    }
    if (method.equals("POST")) {
      if (path.equals("/v1/enterprise/connect")) return connect(request, context);
      if (path.equals("/v1/enterprise/receipts")) return create(request, context);
      var replay = REPLAY.matcher(path);
      if (replay.matches()) return replay(request, context, replay.group(1));
    }
    throw new EnterpriseProblem(404, "找不到企业连接器接口");
  }

  private Response connect(HttpExchange request, Context context)
      throws SQLException, IOException, InterruptedException {
    context.require("runs:write");
    String key = key(request, context);
    JsonNode body = body(request, "workspaceId");
    Owner owner = context.owner(id(body, "workspaceId"));
    if (store.needsConnection(owner, key)) {
      client.connect(owner.tenantId(), owner.subjectId(), owner.workspaceId());
    }
    return new Response(200, Map.of("connector", store.connect(owner, key, clock.instant())));
  }

  private Response create(HttpExchange request, Context context)
      throws SQLException, IOException, InterruptedException {
    context.require("runs:write");
    String key = key(request, context);
    JsonNode body = body(request, "workspaceId", "runId", "ticketId", "title", "decision", "scenario");
    Owner owner = context.owner(id(body, "workspaceId"));
    String runId = body.get("runId").isNull() ? null : id(body, "runId");
    String ticketId = id(body, "ticketId");
    String title = requiredText(body, "title", 80);
    if (runId == null && (!ticketId.equals(EnterpriseModels.EXAMPLE_TICKET)
        || !title.equals(EnterpriseModels.EXAMPLE_TITLE))) {
      throw invalid("示例工单");
    }
    String decision = requiredText(body, "decision", 16);
    if (!DECISIONS.contains(decision)) throw invalid("decision");
    String scenario = requiredText(body, "scenario", 16);
    if (!SCENARIOS.contains(scenario)) throw invalid("scenario");

    var submission = new Submission(runId, ticketId, title, decision, scenario);
    var reserved = store.reserve(owner, key, submission, context.requestId(), context.traceId(), clock.instant());
    if (reserved.completed()) {
      return new Response(200, Map.of("receipt", store.requireReceipt(owner, reserved.eventId())));
    }

    var approval = client.create(owner.tenantId(), owner.subjectId(), owner.workspaceId(),
        key, runId, ticketId, title, decision);
    var created = store.finish(owner, reserved.eventId(), approval, clock.instant());
    return new Response(created.first() ? 201 : 200, Map.of("receipt", created.receipt()));
  }

  private Response replay(HttpExchange request, Context context, String eventId) throws SQLException {
    context.require("runs:write");
    context.require("approvals:write");
    String key = key(request, context);
    JsonNode body = body(request, "workspaceId", "deliveryId");
    Owner owner = context.owner(id(body, "workspaceId"));
    var receipt = store.replay(owner, key, eventId, id(body, "deliveryId"), context.requestId(), clock.instant());
    return new Response(200, Map.of("receipt", receipt));
  }

  private Context context(HttpExchange request) {
    String actual = singleHeader(request, "x-enterprise-token");
    if (actual == null || !MessageDigest.isEqual(token, actual.getBytes(StandardCharsets.UTF_8))) {
      throw new EnterpriseProblem(403, "缺少有效的企业连接器凭据");
    }
    String encoded = singleHeader(request, "x-edge-context");
    try {
      if (encoded != null && encoded.length() <= 8_192 && encoded.matches("[A-Za-z0-9_-]+")) {
        byte[] decoded = Base64.getUrlDecoder().decode(encoded);
        if (Base64.getUrlEncoder().withoutPadding().encodeToString(decoded).equals(encoded)) {
          JsonNode body = json(decoded);
          if (body == null || !body.isObject()) throw invalid("x-edge-context");
          var scopes = new HashSet<String>();
          JsonNode scopeArray = body.path("scopes");
          if (!scopeArray.isArray()) throw invalid("scopes");
          for (JsonNode scope : scopeArray) scopes.add(nonemptyText(scope, "scope"));
          String traceparent = body.path("traceparent").textValue();
          return new Context(requiredText(body, "tenantId", 128), requiredText(body, "subjectId", 128),
              requiredText(body, "requestId", 128), scopes, traceparent,
              optionalText(body, "idempotencyKey", 255));
        }
      }
    } catch (IOException | IllegalArgumentException | EnterpriseProblem ignored) {
      // 无效编码和结构共享同一个响应。
    }
    throw new EnterpriseProblem(403, "缺少有效的 Edge 请求上下文");
  }

  private static String key(HttpExchange request, Context context) {
    String key = singleHeader(request, "Idempotency-Key");
    if (key == null || !key.matches("[\\x20-\\x7e]{1,255}") || key.isBlank()
        || (context.idempotencyKey() != null && !context.idempotencyKey().equals(key))) {
      throw invalid("Idempotency-Key");
    }
    return key;
  }

  private JsonNode body(HttpExchange request, String... fields) {
    try {
      byte[] bytes = request.getRequestBody().readNBytes(MAX_BODY_BYTES + 1);
      if (bytes.length > MAX_BODY_BYTES) throw invalid("body");
      JsonNode body = json(bytes);
      if (body == null || !body.isObject() || body.size() != fields.length) throw invalid("body");
      for (String field : fields) if (!body.has(field)) throw invalid("body");
      return body;
    } catch (IOException error) {
      throw invalid("body");
    }
  }

  private JsonNode json(byte[] bytes) throws IOException {
    return mapper.readTree(StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString());
  }

  private static String id(JsonNode json, String field) {
    String value = requiredText(json, field, 128);
    if (!ID.matcher(value).matches()) throw invalid(field);
    return value;
  }

  private static String optionalText(JsonNode json, String field, int limit) {
    return json.has(field) ? requiredText(json, field, limit) : null;
  }

  private static String requiredText(JsonNode json, String field, int limit) {
    return text(json.path(field), field, limit);
  }

  private static String text(JsonNode node, String field, int limit) {
    String value = nonemptyText(node, field);
    if (value.codePointCount(0, value.length()) > limit) throw invalid(field);
    return value;
  }

  private static String nonemptyText(JsonNode node, String field) {
    if (!node.isTextual()) throw invalid(field);
    String value = node.textValue();
    if (value.isBlank() || !StandardCharsets.UTF_8.newEncoder().canEncode(value)) {
      throw invalid(field);
    }
    return value;
  }

  private static String singleHeader(HttpExchange request, String name) {
    var headers = request.getRequestHeaders().get(name);
    return headers != null && headers.size() == 1 ? headers.getFirst() : null;
  }

  private static EnterpriseProblem invalid(String field) {
    return new EnterpriseProblem(400, field + " 参数无效");
  }

  private static Response failure(int status, String message) {
    return new Response(status, Map.of("message", message));
  }

  @Override
  public void close() {
    server.stop(0);
    executor.shutdownNow();
    executor.close();
  }
}
