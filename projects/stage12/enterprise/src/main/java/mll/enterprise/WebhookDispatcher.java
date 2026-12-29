package mll.enterprise;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.util.HexFormat;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

final class WebhookDispatcher implements AutoCloseable {
    private static final System.Logger LOG = System.getLogger(WebhookDispatcher.class.getName());
    private static final int MAX_ATTEMPTS = 3;
    private static final Duration REQUEST_TIMEOUT = Duration.ofSeconds(3);
    private static final String ALGORITHM = "HmacSHA256";

    interface OutboxStore {
        Optional<Envelope> nextDue(Instant now) throws SQLException;

        void record(Envelope envelope, AttemptResult result) throws SQLException;
    }

    record Envelope(
            String eventId,
            String tenantId,
            String subjectId,
            String workspaceId,
            String runId,
            String ticketId,
            String externalId,
            String customerId,
            String decision,
            String scenario,
            String traceId,
            String deliveryId,
            int round,
            int attempt) {}

    record AttemptResult(
            Instant occurredAt, int httpStatus, String message, String status, Instant dueAt) {}

    private final OutboxStore store;
    private final ObjectMapper mapper;
    private final URI webhookUrl;
    private final SecretKeySpec key;
    private final HttpClient client;
    private final ScheduledExecutorService scheduler;
    private boolean started;

    WebhookDispatcher(OutboxStore store, ObjectMapper mapper, URI webhookUrl, String webhookSecret) {
        this.store = store;
        this.mapper = mapper;
        this.webhookUrl = webhookUrl;
        key = new SecretKeySpec(webhookSecret.getBytes(StandardCharsets.UTF_8), ALGORITHM);
        client = HttpClient.newBuilder()
            .proxy(HttpClient.Builder.NO_PROXY)
                .connectTimeout(REQUEST_TIMEOUT)
                .followRedirects(HttpClient.Redirect.NEVER)
                .build();
        scheduler = Executors.newSingleThreadScheduledExecutor(
                Thread.ofPlatform().name("enterprise-webhook").daemon().factory());
    }

    synchronized void start() {
        if (started) return;
        scheduler.scheduleWithFixedDelay(this::poll, 0, 100, TimeUnit.MILLISECONDS);
        started = true;
    }

    private void poll() {
        try {
            var next = store.nextDue(Instant.now());
            if (next.isEmpty() || Thread.currentThread().isInterrupted()) return;
            var envelope = next.get();
            // 结果落库前进程退出时，重启后仍可按原轮次和次数重新发送。
            var result = deliver(envelope);
            store.record(envelope, result);
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
        } catch (SQLException | JsonProcessingException | RuntimeException error) {
            LOG.log(System.Logger.Level.WARNING, "无法处理企业 Webhook 投递记录");
        }
    }

    private AttemptResult deliver(Envelope envelope)
            throws JsonProcessingException, InterruptedException {
        String timestamp = Long.toString(Instant.now().getEpochSecond());
        byte[] body = encode(envelope);
        var request = HttpRequest.newBuilder(webhookUrl)
                .timeout(REQUEST_TIMEOUT)
                .header("Content-Type", "application/json")
                .header("x-webhook-timestamp", timestamp)
                .header("x-webhook-signature", sign(timestamp, body))
                .POST(HttpRequest.BodyPublishers.ofByteArray(body))
                .build();

        var response = client.sendAsync(request, HttpResponse.BodyHandlers.discarding());
        int status = 0;
        String message;
        try {
            status = response.get(REQUEST_TIMEOUT.toMillis(), TimeUnit.MILLISECONDS).statusCode();
            if (status >= 200 && status < 300) {
                return new AttemptResult(Instant.now(), status, "工作台已接收回执", "delivered", null);
            }
            message = status == 503 ? "工作台暂时无法接收回执" : "工作台返回 HTTP " + status;
        } catch (ExecutionException error) {
            message = error.getCause() instanceof HttpTimeoutException
                    ? "工作台响应超时" : "工作台连接中断";
        } catch (TimeoutException error) {
            response.cancel(true);
            message = "工作台响应超时";
        } catch (InterruptedException error) {
            response.cancel(true);
            throw error;
        }

        Instant occurredAt = Instant.now();
        if (envelope.attempt() >= MAX_ATTEMPTS || permanentFailure(status)) {
            return new AttemptResult(occurredAt, status, message, "dead_letter", null);
        }
        long delaySeconds = envelope.attempt() == 1 ? 1 : 2;
        return new AttemptResult(
                occurredAt, status, message, "retry_wait", occurredAt.plusSeconds(delaySeconds));
    }

    /** 签名、参数或路由不对时重发也不会成功，修好后由人工重放。status 为 0 表示没有收到响应。 */
    private static boolean permanentFailure(int status) {
        return status >= 300 && status < 500 && status != 408 && status != 429;
    }

    private byte[] encode(Envelope envelope) throws JsonProcessingException {
        return mapper.writeValueAsBytes(mapper.createObjectNode()
                .put("eventId", envelope.eventId())
                .put("tenantId", envelope.tenantId())
                .put("subjectId", envelope.subjectId())
                .put("workspaceId", envelope.workspaceId())
                .put("runId", envelope.runId())
                .put("ticketId", envelope.ticketId())
                .put("externalId", envelope.externalId())
                .put("customerId", envelope.customerId())
                .put("decision", envelope.decision())
                .put("scenario", envelope.scenario())
                .put("traceId", envelope.traceId())
                .put("deliveryId", envelope.deliveryId())
                .put("round", envelope.round())
                .put("attempt", envelope.attempt())
                .put("nonce", UUID.randomUUID().toString()));
    }

    private String sign(String timestamp, byte[] body) {
        try {
            Mac mac = Mac.getInstance(ALGORITHM);
            mac.init(key);
            mac.update(timestamp.getBytes(StandardCharsets.US_ASCII));
            mac.update((byte) '.');
            return "sha256=" + HexFormat.of().formatHex(mac.doFinal(body));
        } catch (GeneralSecurityException error) {
            throw new IllegalStateException("无法生成 Webhook 签名", error);
        }
    }

    @Override
    public synchronized void close() {
        scheduler.shutdownNow();
        try {
            if (!scheduler.awaitTermination(3, TimeUnit.SECONDS)) {
                LOG.log(System.Logger.Level.WARNING, "停止企业 Webhook 投递超时");
            }
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
        } finally {
            client.shutdownNow();
        }
    }
}
