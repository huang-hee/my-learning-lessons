package com.mll.lesson;

import com.fasterxml.jackson.databind.JsonNode;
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
import java.util.Arrays;
import java.util.Base64;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;
import java.util.concurrent.locks.ReentrantLock;

/** 用应用凭据换访问令牌，并且存起来重复使用。 */
final class TokenClient {
    /** 剩余时间少于这么多就换新的，免得令牌在路上到期。 */
    static final Duration EARLY = Duration.ofSeconds(30);
    private static final Duration TIMEOUT = Duration.ofSeconds(3);
    private static final ObjectMapper JSON = new ObjectMapper();

    private final URI tokenEndpoint;
    private final HttpClient http;
    private final Clock clock;

    // #region 缓存字段
    private record CacheKey(Registration registration, String scope) {}

    private final ConcurrentMap<CacheKey, AccessToken> cache = new ConcurrentHashMap<>();
    private final ConcurrentMap<CacheKey, ReentrantLock> locks = new ConcurrentHashMap<>();
    // #endregion 缓存字段

    TokenClient(URI tokenEndpoint, HttpClient http, Clock clock) {
        this.tokenEndpoint = tokenEndpoint;
        this.http = http;
        this.clock = clock;
    }

    // #region 换令牌
    /** 向授权服务器换一张新令牌，不看缓存。 */
    AccessToken exchange(Registration registration, String scope) throws IOException, InterruptedException {
        var request = HttpRequest.newBuilder(tokenEndpoint)
                .timeout(TIMEOUT)
                .header("Authorization", basic(registration))
                .header("Content-Type", "application/x-www-form-urlencoded")
                .POST(HttpRequest.BodyPublishers.ofString(
                        "grant_type=client_credentials&scope=" + encode(scope)))
                .build();
        // 从发出请求那一刻起算有效期：宁可早换几毫秒，不能以为它还没到期
        Instant requestedAt = clock.instant();
        var response = http.send(request, HttpResponse.BodyHandlers.ofByteArray());
        if (response.statusCode() != 200) {
            throw new EnterpriseException(response.statusCode(),
                    "授权服务器没有发放令牌：HTTP " + response.statusCode());
        }
        return read(response.body(), scope, requestedAt);
    }
    // #endregion 换令牌

    // #region 凭据编码
    private static String basic(Registration registration) {
        String pair = encode(registration.clientId()) + ":" + encode(registration.clientSecret());
        return "Basic " + Base64.getEncoder().encodeToString(pair.getBytes(StandardCharsets.US_ASCII));
    }

    private static String encode(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8);
    }
    // #endregion 凭据编码

    // #region 读令牌响应
    private static AccessToken read(byte[] body, String scope, Instant requestedAt) throws IOException {
        JsonNode answer;
        try {
            answer = JSON.readTree(body);
        } catch (IOException malformed) {
            // 不带上原来的异常：它的说明里可能有响应原文，也就是令牌
            throw new EnterpriseException(502, "授权服务器的回答不是 JSON");
        }
        String value = answer.path("access_token").asText("");
        long seconds = answer.path("expires_in").asLong(0);
        // 没写 scope 表示和请求的一样
        String granted = answer.path("scope").asText(scope);
        if (!value.matches("[A-Za-z0-9._~+/-]+=*") || seconds <= 0
                || !"bearer".equalsIgnoreCase(answer.path("token_type").asText())
                || !Arrays.asList(granted.split(" ")).contains(scope)) {
            throw new EnterpriseException(502, "授权服务器的回答不能用：缺字段，或者没给需要的权限");
        }
        return new AccessToken(value, requestedAt.plusSeconds(seconds));
    }
    // #endregion 读令牌响应

    // #region 取令牌
    /** 取一张能用的令牌：缓存里有就用缓存的。 */
    AccessToken tokenFor(Registration registration, String scope) throws IOException, InterruptedException {
        return current(registration, scope, null);
    }

    /** 企业系统不认 rejected 这一张了，换一张别的。 */
    AccessToken replace(Registration registration, String scope, AccessToken rejected)
            throws IOException, InterruptedException {
        return current(registration, scope, rejected);
    }

    private AccessToken current(Registration registration, String scope, AccessToken rejected)
            throws IOException, InterruptedException {
        var key = new CacheKey(registration, scope);
        AccessToken cached = cache.get(key);
        if (usable(cached, rejected)) return cached;

        // 锁按凭据和权限分开：等网络的时候，只有要同一张令牌的请求在等
        var lock = locks.computeIfAbsent(key, any -> new ReentrantLock());
        lock.lockInterruptibly();
        try {
            // 排队的时候，前一个线程可能已经换好了
            cached = cache.get(key);
            if (usable(cached, rejected)) return cached;
            AccessToken fresh = exchange(registration, scope);
            cache.put(key, fresh);
            return fresh;
        } finally {
            lock.unlock();
        }
    }

    private boolean usable(AccessToken token, AccessToken rejected) {
        return token != null && !token.equals(rejected)
                && clock.instant().isBefore(token.expiresAt().minus(EARLY));
    }
    // #endregion 取令牌
}
