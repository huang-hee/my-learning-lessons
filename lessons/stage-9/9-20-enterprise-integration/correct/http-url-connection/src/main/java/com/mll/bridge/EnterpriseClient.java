package com.mll.bridge;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.mll.bridge.EnterpriseException.Kind;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.DateTimeException;
import java.time.Duration;
import java.time.Instant;
import java.time.format.DateTimeFormatter;
import java.util.Set;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import org.springframework.stereotype.Component;

/** 老式的 HttpURLConnection，放在虚拟线程里，总时限到了就断开。 */
@Component
public class EnterpriseClient {
    private static final Set<Integer> NOT_OUR_TURN = Set.of(408, 429, 502, 503, 504);

    private record Answer(int status, byte[] body, String retryAfter) {}

    private final BridgeProperties.Enterprise settings;
    private final ObjectMapper json;
    private final Clock clock;

    EnterpriseClient(BridgeProperties settings, ObjectMapper json, Clock clock) {
        this.clock = clock;
        this.settings = settings.enterprise();
        this.json = json;
    }

    public EnterpriseUpdate submit(Outbox.Delivery delivery) throws EnterpriseException {
        HttpURLConnection connection;
        try {
            connection = (HttpURLConnection) URI.create(settings.baseUrl() + "/api/approvals").toURL().openConnection();
        } catch (IOException e) {
            throw new EnterpriseException(Kind.UNAVAILABLE, "地址打不开");
        }
        FutureTask<Answer> task = new FutureTask<>(() -> talk(connection, delivery));
        Thread.ofVirtual().start(task);
        Answer answer;
        try {
            answer = task.get(settings.timeout().toMillis(), TimeUnit.MILLISECONDS);
        } catch (TimeoutException | ExecutionException e) {
            throw new EnterpriseException(Kind.UNAVAILABLE, "没有得到完整的回答");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new EnterpriseException(Kind.UNAVAILABLE, "停机");
        } finally {
            Thread.ofVirtual().start(connection::disconnect);
        }
        if (answer.status() == 401 || answer.status() == 403) {
            throw new EnterpriseException(Kind.DENIED, "HTTP " + answer.status());
        }
        if (NOT_OUR_TURN.contains(answer.status())) {
            throw new EnterpriseException(Kind.UNAVAILABLE, "HTTP " + answer.status(), wait(answer.retryAfter()));
        }
        if (answer.status() >= 500) throw new EnterpriseException(Kind.FAILED, "HTTP " + answer.status());
        if (answer.status() >= 300) throw new EnterpriseException(Kind.REFUSED, "HTTP " + answer.status());
        EnterpriseUpdate update;
        try {
            update = json.readValue(answer.body(), EnterpriseUpdate.class);
        } catch (IOException e) {
            throw new EnterpriseException(Kind.FAILED, "看不懂");
        }
        if (update == null || update.externalId() == null || update.externalId().isBlank() || update.status() == null
                || update.sequence() < 1 || !delivery.approvalId().equals(update.approvalId())) {
            throw new EnterpriseException(Kind.FAILED, "回执缺字段");
        }
        return update;
    }

    private Duration wait(String retryAfter) {
        if (retryAfter == null) return Duration.ZERO;
        try {
            return Duration.ofSeconds(Integer.parseInt(retryAfter));
        } catch (NumberFormatException notSeconds) {
            // 可能是日期
        }
        try {
            Instant at = Instant.from(DateTimeFormatter.RFC_1123_DATE_TIME.parse(retryAfter));
            Duration left = Duration.between(clock.instant(), at);
            return left.isNegative() ? Duration.ZERO : left;
        } catch (DateTimeException unknown) {
            return Duration.ZERO;
        }
    }

    private Answer talk(HttpURLConnection connection, Outbox.Delivery delivery) throws IOException {
        connection.setInstanceFollowRedirects(false);
        connection.setRequestMethod("POST");
        connection.setDoOutput(true);
        connection.setRequestProperty("Authorization", "Bearer " + settings.apiKey().value());
        connection.setRequestProperty("Content-Type", "application/json");
        connection.setRequestProperty("Idempotency-Key", delivery.eventId());
        byte[] body = delivery.payload().getBytes(StandardCharsets.UTF_8);
        connection.setFixedLengthStreamingMode(body.length);
        connection.getOutputStream().write(body);
        int status = connection.getResponseCode();
        try (InputStream in = status >= 400 ? connection.getErrorStream() : connection.getInputStream()) {
            return new Answer(
                    status, in == null ? new byte[0] : in.readAllBytes(), connection.getHeaderField("Retry-After"));
        }
    }
}
