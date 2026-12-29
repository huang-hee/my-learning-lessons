package com.mll.lesson;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;

/** 带着应用令牌调用企业系统的接口。 */
final class EnterpriseClient implements EnterpriseGateway {
    private static final Duration TIMEOUT = Duration.ofSeconds(3);
    private static final ObjectMapper JSON = new ObjectMapper();

    private final URI baseUrl;
    private final HttpClient http;
    private final TokenClient tokens;

    /** 企业系统收的请求体。 */
    private record Payload(String operationId, String title, String description) {}

    EnterpriseClient(URI baseUrl, HttpClient http, TokenClient tokens) {
        this.baseUrl = baseUrl;
        this.http = http;
        this.tokens = tokens;
    }

    @Override
    public String create(Registration registration, ResourceKind kind, String operationId, Content content)
            throws IOException, InterruptedException {
        // TODO 第 3 步：带令牌建单，令牌被拒绝时换一张再发一次
        throw new UnsupportedOperationException("第 3 步：还没有写 create");
    }

    private HttpResponse<byte[]> submit(ResourceKind kind, AccessToken token, byte[] body)
            throws IOException, InterruptedException {
        var request = HttpRequest.newBuilder(baseUrl.resolve(kind.path()))
                .timeout(TIMEOUT)
                .header("Authorization", "Bearer " + token.value())
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofByteArray(body))
                .build();
        return http.send(request, HttpResponse.BodyHandlers.ofByteArray());
    }

    private static String readId(byte[] body) throws IOException {
        try {
            String id = JSON.readTree(body).path("externalId").asText("");
            if (!id.isBlank()) return id;
        } catch (IOException malformed) {
            // 和缺编号一样处理
        }
        throw new EnterpriseException(502, "企业系统的回答里没有编号");
    }
}
