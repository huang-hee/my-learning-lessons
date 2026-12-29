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

    TokenClient(URI tokenEndpoint, HttpClient http, Clock clock) {
        this.tokenEndpoint = tokenEndpoint;
        this.http = http;
        this.clock = clock;
    }

    /** 向授权服务器换一张新令牌，不看缓存。 */
    AccessToken exchange(Registration registration, String scope) throws IOException, InterruptedException {
        // TODO 第 1 步：发出换令牌的请求，检查回答，算出到期时间
        throw new UnsupportedOperationException("第 1 步：还没有写 exchange");
    }

    /** 取一张能用的令牌：缓存里有就用缓存的。 */
    AccessToken tokenFor(Registration registration, String scope) throws IOException, InterruptedException {
        // TODO 第 2 步：先看缓存，快到期或者没有时才换
        throw new UnsupportedOperationException("第 2 步：还没有写 tokenFor");
    }

    /** 企业系统不认 rejected 这一张了，换一张别的。 */
    AccessToken replace(Registration registration, String scope, AccessToken rejected)
            throws IOException, InterruptedException {
        // TODO 第 2 步：和 tokenFor 一样，只是不能再给 rejected
        throw new UnsupportedOperationException("第 2 步：还没有写 replace");
    }
}
