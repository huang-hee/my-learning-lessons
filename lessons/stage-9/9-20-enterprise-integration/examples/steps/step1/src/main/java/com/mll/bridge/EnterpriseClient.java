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

    /** 把一个决定登记到企业系统。每次重试带同一个 Idempotency-Key，对方只登记一次。 */
    public EnterpriseUpdate submit(Outbox.Delivery delivery) throws EnterpriseException {
        // TODO 第 3 步：发送请求，按状态码分出是哪一种失败
        throw new EnterpriseException(Kind.REFUSED, "第 3 步还没写");
    }

    // TODO 第 3 步：从发出到读完响应体，一共只等 timeout 这么久

    // TODO 第 3 步：读出回执，看不懂的内容当作没成功
}
