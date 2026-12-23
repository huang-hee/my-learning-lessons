package mll.enterprise;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;
import java.util.concurrent.locks.ReentrantLock;

final class ExternalEnterpriseClient implements AutoCloseable {
    static final String WRITE_SCOPE = "approvals:write";
    static final String TOKEN_PATH = "/oauth/token";
    static final String APPROVAL_PATH = "/api/approvals";
    static final String INVALID_TOKEN = "Bearer realm=\"enterprise\", error=\"invalid_token\"";
    private static final Duration TIMEOUT = Duration.ofSeconds(3);
    private static final ObjectMapper JSON = new ObjectMapper().enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS);
    private final HttpClient http;
    private final URI address;
    private final String authorization;
    private final Clock clock;
    private final ConcurrentMap<Owner, Token> tokens = new ConcurrentHashMap<>();
    private final ConcurrentMap<Owner, ReentrantLock> refreshLocks = new ConcurrentHashMap<>();

    record Owner(String tenantId, String subjectId, String workspaceId) {}

    record Submission(Owner owner, String operationId, String runId, String ticketId, String title, String decision) {}

    record Approval(String externalId, String customerId, String decision) {}

    private record Token(String value, Instant expiresAt) {
        boolean usable(Token rejected, Instant now) {
            return this != rejected && now.isBefore(expiresAt);
        }
    }

    static final class Failure extends IOException {
        private final int status;

        Failure(int status, String message) {
            super(message);
            this.status = status;
        }

        int status() {
            return status;
        }
    }

    ExternalEnterpriseClient(URI address, String clientId, String clientSecret, Clock clock) {
        if (!"http".equals(address.getScheme()) || !"127.0.0.1".equals(address.getHost())
                || address.getPort() <= 0 || address.getRawUserInfo() != null) {
            throw new IllegalArgumentException("模拟企业地址必须为本机 IPv4 回环地址");
        }
        this.address = address;
        this.clock = clock;
        authorization = basicAuthorization(clientId, clientSecret);
        http = HttpClient.newBuilder()
                .proxy(HttpClient.Builder.NO_PROXY)
                .connectTimeout(TIMEOUT)
                .followRedirects(HttpClient.Redirect.NEVER)
                .build();
    }

    void connect(String tenantId, String subjectId, String workspaceId) throws IOException, InterruptedException {
        tokenFor(new Owner(tenantId, subjectId, workspaceId), null);
    }

    Approval create(
            String tenantId, String subjectId, String workspaceId, String operationId, String runId,
            String ticketId, String title, String decision) throws IOException, InterruptedException {
        var owner = new Owner(tenantId, subjectId, workspaceId);
        var body = JSON.writeValueAsBytes(new Submission(owner, operationId, runId, ticketId, title, decision));
        Token token = tokenFor(owner, null);
        var response = submit(token, body);
        if (response.statusCode() == 401
                && response.headers().firstValue("WWW-Authenticate").filter(INVALID_TOKEN::equals).isPresent()) {
            // 使用同一请求重试，外部系统用稳定的 operationId 去重。
            response = submit(tokenFor(owner, token), body);
        }
        return switch (response.statusCode()) {
            case 200, 201 -> readApproval(response.body(), decision);
            case 400 -> throw new Failure(400, "企业审批参数无效");
            case 403 -> throw new Failure(403, "企业审批授权不足");
            case 409 -> throw new Failure(409, "企业审批请求与已有工单冲突");
            default -> throw new Failure(503, "企业审批服务暂时不可用");
        };
    }

    private Approval readApproval(byte[] body, String decision) throws IOException {
        Approval approval;
        try {
            approval = JSON.readValue(body, Approval.class);
        } catch (JsonProcessingException malformed) {
            throw new Failure(503, "企业审批回执无效");
        }
        if (approval == null || approval.externalId() == null || approval.customerId() == null
                || !approval.externalId().matches("INC-[0-9]+") || !approval.customerId().matches("CRM-[0-9]+")
                || !decision.equals(approval.decision())) {
            throw new Failure(503, "企业审批回执无效");
        }
        return approval;
    }

    private HttpResponse<byte[]> submit(Token token, byte[] body) throws IOException, InterruptedException {
        return http.send(HttpRequest.newBuilder(address.resolve(APPROVAL_PATH))
                .timeout(TIMEOUT)
                .header("Authorization", "Bearer " + token.value())
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofByteArray(body))
                .build(), HttpResponse.BodyHandlers.ofByteArray());
    }

    private Token tokenFor(Owner owner, Token rejected) throws IOException, InterruptedException {
        Token cached = tokens.get(owner);
        if (cached != null && cached.usable(rejected, clock.instant())) return cached;
        // 换令牌要等远程响应。锁按归属分开，只让同一归属的并发请求合并成一次。
        var refreshLock = refreshLocks.computeIfAbsent(owner, key -> new ReentrantLock());
        refreshLock.lockInterruptibly();
        try {
            Instant now = clock.instant();
            tokens.values().removeIf(value -> !now.isBefore(value.expiresAt()));
            Token current = tokens.get(owner);
            if (current != null && current.usable(rejected, now)) return current;
            if (rejected != null) tokens.remove(owner, rejected);
            Token fresh = exchangeToken(owner, now);
            tokens.put(owner, fresh);
            return fresh;
        } finally {
            // 新令牌先写入缓存再移除锁，之后才来的请求直接读缓存。
            refreshLocks.remove(owner, refreshLock);
            refreshLock.unlock();
        }
    }

    private Token exchangeToken(Owner owner, Instant now) throws IOException, InterruptedException {
        // 三个归属字段是模拟企业的扩展，由服务端在验证工作台身份后填写。
        String form = "grant_type=client_credentials&scope=" + formEncode(WRITE_SCOPE)
                + "&tenant_id=" + formEncode(owner.tenantId())
                + "&subject_id=" + formEncode(owner.subjectId())
                + "&workspace_id=" + formEncode(owner.workspaceId());
        var response = http.send(HttpRequest.newBuilder(address.resolve(TOKEN_PATH))
                .timeout(TIMEOUT)
                .header("Authorization", authorization)
                .header("Content-Type", "application/x-www-form-urlencoded")
                .POST(HttpRequest.BodyPublishers.ofString(form))
                .build(), HttpResponse.BodyHandlers.ofByteArray());
        if (response.statusCode() != 200) throw new Failure(503, "企业授权服务暂时不可用");
        try {
            var body = JSON.readTree(response.body());
            if (body == null || !body.isObject()) throw new Failure(503, "企业授权响应无效");
            String value = body.path("access_token").asText("");
            long expiresIn = body.path("expires_in").longValue();
            if (!value.matches("[A-Za-z0-9._~-]+") || expiresIn < 1 || expiresIn > 3600
                    || !body.path("expires_in").isIntegralNumber() || !body.path("expires_in").canConvertToLong()
                    || !"Bearer".equalsIgnoreCase(body.path("token_type").asText())
                    || !WRITE_SCOPE.equals(body.path("scope").asText())) {
                throw new Failure(503, "企业授权响应无效");
            }
            return new Token(value, now.plusSeconds(expiresIn - 1));
        } catch (JsonProcessingException malformed) {
            throw new Failure(503, "企业授权响应无效");
        }
    }

    static String basicAuthorization(String clientId, String clientSecret) {
        String pair = formEncode(clientId) + ":" + formEncode(clientSecret);
        return "Basic " + Base64.getEncoder().encodeToString(pair.getBytes(StandardCharsets.US_ASCII));
    }

    static String formEncode(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8);
    }

    @Override
    public void close() {
        http.close();
    }
}
