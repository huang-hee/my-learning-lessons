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

    // #region 建单
    @Override
    public String create(Registration registration, ResourceKind kind, String operationId, Content content)
            throws IOException, InterruptedException {
        byte[] body = JSON.writeValueAsBytes(new Payload(operationId, content.title(), content.description()));
        AccessToken token = tokens.tokenFor(registration, kind.writeScope());
        var response = submit(kind, token, body);
        if (tokenRejected(response)) {
            // 令牌换一张，请求体原样再发：operationId 没变，对方认得出是同一次操作
            token = tokens.replace(registration, kind.writeScope(), token);
            response = submit(kind, token, body);
        }
        return switch (response.statusCode()) {
            case 200, 201 -> readId(response.body());
            case 403 -> throw new EnterpriseException(403, "应用没有「" + kind.writeScope() + "」权限");
            case 409 -> throw new EnterpriseException(409, "这个操作编号在企业系统里对应另一份内容");
            default -> throw new EnterpriseException(response.statusCode(),
                    "企业系统没有办成：HTTP " + response.statusCode());
        };
    }
    // #endregion 建单

    // #region 令牌被拒绝
    private static boolean tokenRejected(HttpResponse<?> response) {
        return response.statusCode() == 401
                && response.headers().firstValue("WWW-Authenticate")
                        .filter(value -> value.contains("error=\"invalid_token\"")).isPresent();
    }
    // #endregion 令牌被拒绝

    // #region 发请求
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
    // #endregion 发请求
}
