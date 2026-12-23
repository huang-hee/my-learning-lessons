package com.mll.bridge;

// region imports
import com.fasterxml.jackson.databind.ObjectMapper;
import com.mll.bridge.EnterpriseException.Kind;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpRequest.BodyPublishers;
import java.net.http.HttpResponse;
import java.net.http.HttpResponse.BodyHandlers;
import java.time.Clock;
import java.time.Duration;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import org.springframework.stereotype.Component;
// endregion imports

/** 企业审批系统的客户端。只管一次调用，重不重试由 OutboxDispatcher 决定。 */
@Component
public class EnterpriseClient {
    private final BridgeProperties.Enterprise settings;
    private final ObjectMapper json;
    private final Clock clock;
    private final HttpClient http;

    EnterpriseClient(BridgeProperties settings, ObjectMapper json, Clock clock) {
        this.settings = settings.enterprise();
        this.json = json;
        this.clock = clock;
        this.http = HttpClient.newBuilder()
                .version(HttpClient.Version.HTTP_1_1)
                .connectTimeout(this.settings.timeout())
                .build();
    }

    // region submit
    /** 登记一个决定。每次重试带同一个 Idempotency-Key，对方只登记一次。 */
    public EnterpriseUpdate submit(Outbox.Delivery delivery)
            throws EnterpriseException {
        HttpRequest request = HttpRequest
                .newBuilder(URI.create(settings.baseUrl() + "/api/approvals"))
                .header("Authorization", "Bearer " + settings.apiKey().value())
                .header("Content-Type", "application/json")
                .header("Idempotency-Key", delivery.eventId())
                .POST(BodyPublishers.ofString(delivery.payload()))
                .build();
        HttpResponse<byte[]> response = await(
                http.sendAsync(request, BodyHandlers.ofByteArray()));
        int status = response.statusCode();
        if (status / 100 == 2) return receipt(delivery, response.body());
        Kind kind = switch (status) {
            // 太忙、网关后面没人：还没轮到处理这张单
            case 408, 429, 502, 503, 504 -> Kind.UNAVAILABLE;
            case 401, 403 -> Kind.DENIED;
            default -> status >= 500 ? Kind.FAILED : Kind.REFUSED;
        };
        Duration wait = kind == Kind.UNAVAILABLE
                ? RetryAfter.parse(response.headers(), clock.instant())
                : Duration.ZERO;
        throw new EnterpriseException(kind, "企业系统返回 " + status, wait);
    }
    // endregion submit

    // region await
    /** 从发出到读完响应体，一共只等 timeout 这么久。 */
    private HttpResponse<byte[]> await(
            CompletableFuture<HttpResponse<byte[]>> pending)
            throws EnterpriseException {
        try {
            return pending.get(
                    settings.timeout().toMillis(), TimeUnit.MILLISECONDS);
        } catch (TimeoutException e) {
            pending.cancel(true);
            throw new EnterpriseException(
                    Kind.UNAVAILABLE, "企业系统响应超时");
        } catch (ExecutionException e) {
            throw new EnterpriseException(
                    Kind.UNAVAILABLE, "连不上企业系统");
        } catch (InterruptedException e) {
            pending.cancel(true);
            Thread.currentThread().interrupt();
            throw new EnterpriseException(Kind.UNAVAILABLE, "停机时中断");
        }
    }
    // endregion await

    // region receipt
    /** 说是成功了，内容却看不懂：当作没成功，下次带着同一个键再问一遍。 */
    private EnterpriseUpdate receipt(Outbox.Delivery delivery, byte[] body)
            throws EnterpriseException {
        try {
            var update = json.readValue(body, EnterpriseUpdate.class);
            if (update != null
                    && delivery.approvalId().equals(update.approvalId())
                    && update.externalId() != null
                    && update.externalId().matches("[A-Za-z0-9_-]{1,64}")
                    && update.status() != null
                    && update.sequence() > 0) {
                return update;
            }
        } catch (IOException e) {
            // 和字段不全一样处理
        }
        throw new EnterpriseException(Kind.FAILED, "企业系统的回答看不懂");
    }
    // endregion receipt
}
