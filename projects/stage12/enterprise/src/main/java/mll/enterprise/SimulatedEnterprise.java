package mll.enterprise;

import static mll.enterprise.ExternalEnterpriseClient.APPROVAL_PATH;
import static mll.enterprise.ExternalEnterpriseClient.INVALID_TOKEN;
import static mll.enterprise.ExternalEnterpriseClient.TOKEN_PATH;
import static mll.enterprise.ExternalEnterpriseClient.WRITE_SCOPE;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Instant;
import java.util.HashMap;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import mll.enterprise.ExternalEnterpriseClient.Approval;
import mll.enterprise.ExternalEnterpriseClient.Owner;
import mll.enterprise.ExternalEnterpriseClient.Submission;
import org.sqlite.SQLiteConfig;

/** 回环地址上的演示审批系统。实际企业服务使用 TLS，并由企业配置应用的授权归属。 */
final class SimulatedEnterprise implements AutoCloseable {
    static final String CLIENT_ID = "stage12-connector";
    private static final String READ_SCOPE = "approvals:read";
    private static final int TOKEN_SECONDS = 30;
    private static final int BODY_LIMIT = 16 * 1024;
    private static final ObjectMapper JSON = new ObjectMapper()
            .enable(JsonParser.Feature.STRICT_DUPLICATE_DETECTION)
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS);

    private final HttpServer server;
    private final ExecutorService handlers;
    private final URI address;
    private final ExternalEnterpriseClient client;
    private final Clock clock;
    private final byte[] basicAuthorization;
    private final String databaseUrl;
    private final SQLiteConfig database = new SQLiteConfig();
    private final Map<String, Grant> grants = new ConcurrentHashMap<>();

    private record Grant(Owner owner, String scope, Instant expiresAt) {}

    private record StoredApproval(Approval approval, boolean created) {}

    SimulatedEnterprise(Path path) throws IOException, SQLException {
        this(path, Clock.systemUTC(), UUID.randomUUID().toString());
    }

    SimulatedEnterprise(Path path, Clock clock, String clientSecret) throws IOException, SQLException {
        this.clock = clock;
        basicAuthorization = ExternalEnterpriseClient.basicAuthorization(CLIENT_ID, clientSecret)
                .getBytes(StandardCharsets.US_ASCII);
        databaseUrl = "jdbc:sqlite:" + path.toAbsolutePath();
        database.setBusyTimeout(2000);
        database.setTransactionMode(SQLiteConfig.TransactionMode.IMMEDIATE);
        try (var connection = database.createConnection(databaseUrl); var statement = connection.createStatement()) {
            statement.executeUpdate("""
                    CREATE TABLE IF NOT EXISTS approvals (
                        sequence INTEGER PRIMARY KEY,
                        tenant_id TEXT NOT NULL,
                        subject_id TEXT NOT NULL,
                        workspace_id TEXT NOT NULL,
                        operation_id TEXT NOT NULL,
                        run_id TEXT,
                        ticket_id TEXT NOT NULL,
                        title TEXT NOT NULL,
                        decision TEXT NOT NULL,
                        UNIQUE (tenant_id, subject_id, workspace_id, operation_id),
                        UNIQUE (tenant_id, subject_id, workspace_id, run_id)
                    )
                    """);
        }
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        handlers = Executors.newVirtualThreadPerTaskExecutor();
        server.setExecutor(handlers);
        server.createContext(TOKEN_PATH, this::issueToken);
        server.createContext(APPROVAL_PATH, this::submitApproval);
        address = URI.create("http://127.0.0.1:" + server.getAddress().getPort());
        client = new ExternalEnterpriseClient(address, CLIENT_ID, clientSecret, Clock.systemUTC());
        server.start();
    }

    ExternalEnterpriseClient client() {
        return client;
    }

    URI address() {
        return address;
    }

    private void issueToken(HttpExchange exchange) throws IOException {
        try (exchange) {
            exchange.getResponseHeaders().set("Cache-Control", "no-store");
            exchange.getResponseHeaders().set("Pragma", "no-cache");
            if (!accepts(exchange, TOKEN_PATH, "application/x-www-form-urlencoded")) return;
            if (!MessageDigest.isEqual(basicAuthorization, authorization(exchange).getBytes(StandardCharsets.US_ASCII))) {
                exchange.getResponseHeaders().set("WWW-Authenticate", "Basic realm=\"enterprise\"");
                send(exchange, 401, Map.of("error", "invalid_client"));
                return;
            }
            byte[] body = readBody(exchange);
            if (body == null) return;
            Map<String, String> form;
            try {
                form = formFields(new String(body, StandardCharsets.UTF_8));
            } catch (IllegalArgumentException malformed) {
                send(exchange, 400, Map.of("error", "invalid_request"));
                return;
            }
            if (!"client_credentials".equals(form.get("grant_type"))) {
                send(exchange, 400, Map.of("error", "unsupported_grant_type"));
                return;
            }
            String scope = form.get("scope");
            if (!WRITE_SCOPE.equals(scope) && !READ_SCOPE.equals(scope)) {
                send(exchange, 400, Map.of("error", "invalid_scope"));
                return;
            }
            var owner = new Owner(form.get("tenant_id"), form.get("subject_id"), form.get("workspace_id"));
            if (!validOwner(owner) || form.containsKey("client_id") || form.containsKey("client_secret")) {
                send(exchange, 400, Map.of("error", "invalid_request"));
                return;
            }
            Instant now = clock.instant();
            grants.values().removeIf(grant -> !now.isBefore(grant.expiresAt()));
            String token = UUID.randomUUID().toString();
            grants.put(token, new Grant(owner, scope, now.plusSeconds(TOKEN_SECONDS)));
            send(exchange, 200, Map.of(
                    "access_token", token, "token_type", "Bearer", "expires_in", TOKEN_SECONDS, "scope", scope));
        }
    }

    private void submitApproval(HttpExchange exchange) throws IOException {
        try (exchange) {
            if (!accepts(exchange, APPROVAL_PATH, "application/json")) return;
            String authorization = authorization(exchange);
            Grant grant = authorization.startsWith("Bearer ") ? grants.get(authorization.substring(7)) : null;
            if (grant == null || !clock.instant().isBefore(grant.expiresAt())) {
                exchange.getResponseHeaders().set("WWW-Authenticate", INVALID_TOKEN);
                send(exchange, 401, Map.of("error", "invalid_token"));
                return;
            }
            if (!WRITE_SCOPE.equals(grant.scope())) {
                exchange.getResponseHeaders().set(
                        "WWW-Authenticate", "Bearer realm=\"enterprise\", error=\"insufficient_scope\", scope=\"" + WRITE_SCOPE + "\"");
                send(exchange, 403, Map.of("error", "insufficient_scope"));
                return;
            }
            byte[] body = readBody(exchange);
            if (body == null) return;
            Submission request;
            try {
                request = JSON.readValue(body, Submission.class);
            } catch (JsonProcessingException malformed) {
                send(exchange, 400, Map.of("error", "invalid_request"));
                return;
            }
            if (!validSubmission(request)) {
                send(exchange, 400, Map.of("error", "invalid_request"));
                return;
            }
            if (!grant.owner().equals(request.owner())) {
                send(exchange, 403, Map.of("error", "owner_mismatch"));
                return;
            }
            try {
                StoredApproval stored = storeApproval(request);
                if (stored == null) {
                    send(exchange, 409, Map.of("error", "approval_conflict"));
                    return;
                }
                send(exchange, stored.created() ? 201 : 200, stored.approval());
            } catch (SQLException unavailable) {
                send(exchange, 503, Map.of("error", "temporarily_unavailable"));
            }
        }
    }

    private StoredApproval storeApproval(Submission request) throws SQLException {
        try (var connection = database.createConnection(databaseUrl)) {
            connection.setAutoCommit(false);
            try {
                StoredApproval stored = storeApproval(connection, request);
                connection.commit();
                return stored;
            } catch (SQLException failure) {
                connection.rollback();
                throw failure;
            }
        }
    }

    private static StoredApproval storeApproval(Connection connection, Submission request) throws SQLException {
        try (var find = connection.prepareStatement("""
                SELECT sequence, operation_id, run_id, ticket_id, title, decision FROM approvals
                WHERE tenant_id = ? AND subject_id = ? AND workspace_id = ?
                    AND (operation_id = ? OR run_id = ?)
                """)) {
            bindOwner(find, request.owner());
            find.setString(4, request.operationId());
            find.setString(5, request.runId());
            try (var rows = find.executeQuery()) {
                if (rows.next()) {
                    boolean same = request.operationId().equals(rows.getString("operation_id"))
                            && Objects.equals(request.runId(), rows.getString("run_id"))
                            && request.ticketId().equals(rows.getString("ticket_id"))
                            && request.title().equals(rows.getString("title"))
                            && request.decision().equals(rows.getString("decision"));
                    return same ? new StoredApproval(approval(rows.getLong("sequence"), request.decision()), false) : null;
                }
            }
        }
        try (var insert = connection.prepareStatement("""
                INSERT INTO approvals (tenant_id, subject_id, workspace_id, operation_id, run_id, ticket_id, title, decision)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING sequence
                """)) {
            bindOwner(insert, request.owner());
            insert.setString(4, request.operationId());
            insert.setString(5, request.runId());
            insert.setString(6, request.ticketId());
            insert.setString(7, request.title());
            insert.setString(8, request.decision());
            try (var rows = insert.executeQuery()) {
                rows.next();
                return new StoredApproval(approval(rows.getLong("sequence"), request.decision()), true);
            }
        }
    }

    private static void bindOwner(PreparedStatement statement, Owner owner) throws SQLException {
        statement.setString(1, owner.tenantId());
        statement.setString(2, owner.subjectId());
        statement.setString(3, owner.workspaceId());
    }

    private static Approval approval(long sequence, String decision) {
        return new Approval("INC-" + (122 + sequence), "CRM-042", decision);
    }

    private static boolean validSubmission(Submission request) {
        return request != null && validOwner(request.owner())
                && request.operationId() != null && request.operationId().matches("[ -~]{1,255}") && !request.operationId().isBlank()
                && (request.runId() == null || hasText(request.runId()))
                && hasText(request.ticketId()) && hasText(request.title())
                && ("APPROVED".equals(request.decision()) || "REJECTED".equals(request.decision()));
    }

    private static boolean validOwner(Owner owner) {
        return owner != null && hasText(owner.tenantId()) && hasText(owner.subjectId()) && hasText(owner.workspaceId());
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }

    private static String authorization(HttpExchange exchange) {
        var values = exchange.getRequestHeaders().get("Authorization");
        return values != null && values.size() == 1 ? values.getFirst() : "";
    }

    private static boolean accepts(HttpExchange exchange, String path, String contentType) throws IOException {
        if (!path.equals(exchange.getRequestURI().getRawPath()) || exchange.getRequestURI().getRawQuery() != null) {
            send(exchange, 404, Map.of("error", "not_found"));
            return false;
        }
        if (!"POST".equals(exchange.getRequestMethod())) {
            exchange.getResponseHeaders().set("Allow", "POST");
            send(exchange, 405, Map.of("error", "method_not_allowed"));
            return false;
        }
        var types = exchange.getRequestHeaders().get("Content-Type");
        if (types == null || types.size() != 1 || !contentType.equalsIgnoreCase(types.getFirst().split(";", 2)[0].strip())) {
            send(exchange, 415, Map.of("error", "unsupported_media_type"));
            return false;
        }
        return true;
    }

    private static Map<String, String> formFields(String body) {
        Map<String, String> fields = new HashMap<>();
        for (String pair : body.split("&", -1)) {
            String[] parts = pair.split("=", 2);
            if (parts.length != 2) throw new IllegalArgumentException("表单字段缺少等号");
            String key = URLDecoder.decode(parts[0], StandardCharsets.UTF_8);
            String value = URLDecoder.decode(parts[1], StandardCharsets.UTF_8);
            if (fields.putIfAbsent(key, value) != null) throw new IllegalArgumentException("表单字段重复");
        }
        return fields;
    }

    private static byte[] readBody(HttpExchange exchange) throws IOException {
        byte[] bytes = exchange.getRequestBody().readNBytes(BODY_LIMIT + 1);
        if (bytes.length <= BODY_LIMIT) return bytes;
        send(exchange, 413, Map.of("error", "request_too_large"));
        return null;
    }

    private static void send(HttpExchange exchange, int status, Object body) throws IOException {
        byte[] bytes = JSON.writeValueAsBytes(body);
        exchange.getResponseHeaders().set("Content-Type", "application/json; charset=UTF-8");
        exchange.sendResponseHeaders(status, bytes.length);
        exchange.getResponseBody().write(bytes);
    }

    @Override
    public void close() {
        server.stop(0);
        handlers.close();
        client.close();
    }
}
