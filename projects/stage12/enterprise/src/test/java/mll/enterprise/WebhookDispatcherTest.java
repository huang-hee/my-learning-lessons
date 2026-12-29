package mll.enterprise;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.HexFormat;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import mll.enterprise.WebhookDispatcher.AttemptResult;
import mll.enterprise.WebhookDispatcher.Envelope;
import mll.enterprise.WebhookDispatcher.OutboxStore;
import org.junit.jupiter.api.Test;

final class WebhookDispatcherTest {
    private static final String ROUTE = "/v1/webhooks/enterprise";
    private static final String FIXTURE_KEY = "课堂签名";
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final Set<String> BODY_FIELDS = Set.of(
            "eventId", "tenantId", "subjectId", "workspaceId", "runId", "ticketId", "externalId",
            "customerId", "decision", "scenario", "traceId", "deliveryId", "round", "attempt", "nonce");

    @Test
    void retriesDueDeliveryAfterRestartWithOriginalBusinessFieldsAndNewSignature() throws Exception {
        var store = new FixtureStore("fail_once");
        try (var receiver = new Receiver(body -> body.get("attempt").asInt() == 1 ? 503 : 200)) {
            Receipt first;
            try (var worker = dispatcher(store, receiver)) {
                worker.start();
                first = receiver.take();
                var failure = store.take();
                assertEquals("retry_wait", failure.status());
                assertEquals(503, failure.httpStatus());
                assertEquals("工作台暂时无法接收回执", failure.message());
                assertEquals(failure.occurredAt().plusSeconds(1), failure.dueAt());
            }
            try (var worker = dispatcher(store, receiver)) {
                worker.start();
                var second = receiver.take();
                assertEquals("delivered", store.take().status());
                assertSigned(first);
                assertSigned(second);
                assertNewSignature(first, second);

                var firstBody = JSON.readTree(first.body());
                var secondBody = JSON.readTree(second.body());
                assertEquals(1, firstBody.get("attempt").asInt());
                assertEquals(2, secondBody.get("attempt").asInt());
                for (String field : BODY_FIELDS) {
                    if (!Set.of("attempt", "nonce").contains(field)) {
                        assertEquals(firstBody.get(field), secondBody.get(field), field);
                    }
                }
            }
        }
    }

    @Test
    void recordsThreeFailuresWithBackoffAndDeliversNewRoundOfDeadLetter() throws Exception {
        var store = new FixtureStore("always_fail");
        try (var receiver = new Receiver(body -> body.get("round").asInt() == 1 ? 503 : 200);
                var worker = dispatcher(store, receiver)) {
            worker.start();
            var firstRequest = receiver.take();
            var first = store.take();
            var secondRequest = receiver.take();
            var second = store.take();
            var thirdRequest = receiver.take();
            var third = store.take();
            assertNewSignature(firstRequest, secondRequest);
            assertNewSignature(secondRequest, thirdRequest);
            assertEquals(first.occurredAt().plusSeconds(1), first.dueAt());
            assertEquals("retry_wait", second.status());
            assertEquals(second.occurredAt().plusSeconds(2), second.dueAt());
            assertEquals("dead_letter", third.status());
            assertNull(third.dueAt());
            assertNull(receiver.requests.poll(250, TimeUnit.MILLISECONDS));

            store.queueReplay();
            var replay = receiver.take();
            assertEquals("delivered", store.take().status());
            assertSigned(replay);
            var body = JSON.readTree(replay.body());
            assertEquals("event-1", body.get("eventId").asText());
            assertEquals("delivery-2", body.get("deliveryId").asText());
            assertEquals(2, body.get("round").asInt());
            assertEquals(1, body.get("attempt").asInt());
            assertEquals("always_fail", body.get("scenario").asText());
        }
    }

    @Test
    void movesPermanentFailureToDeadLetterWithoutRetry() throws Exception {
        for (int status : new int[] {302, 400, 401, 404, 409}) {
            var store = new FixtureStore("normal");
            try (var receiver = new Receiver(body -> status); var worker = dispatcher(store, receiver)) {
                worker.start();
                receiver.take();
                var failure = store.take();
                assertEquals("dead_letter", failure.status(), "HTTP " + status);
                assertEquals(status, failure.httpStatus());
                assertEquals("工作台返回 HTTP " + status, failure.message());
                assertNull(failure.dueAt());
                assertNull(receiver.requests.poll(250, TimeUnit.MILLISECONDS));
            }
        }
    }

    @Test
    void retriesTimeoutAndThrottlingResponses() throws Exception {
        for (int status : new int[] {408, 429, 500}) {
            var store = new FixtureStore("normal");
            try (var receiver = new Receiver(body -> status); var worker = dispatcher(store, receiver)) {
                worker.start();
                receiver.take();
                var failure = store.take();
                assertEquals("retry_wait", failure.status(), "HTTP " + status);
                assertEquals(failure.occurredAt().plusSeconds(1), failure.dueAt());
            }
        }
    }

    @Test
    void retriesWhenReceiverGetsRequestButResponseIsLost() throws Exception {
        var store = new FixtureStore("normal");
        Set<String> consumedEvents = ConcurrentHashMap.newKeySet();
        try (var receiver = new Receiver(body -> consumedEvents.add(body.get("eventId").asText())
                        ? 0 : 200);
                var worker = dispatcher(store, receiver)) {
            worker.start();
            var first = receiver.take();
            var failure = store.take();
            assertEquals(0, failure.httpStatus());
            assertEquals("retry_wait", failure.status());
            var second = receiver.take();
            assertEquals("delivered", store.take().status());
            assertNewSignature(first, second);
            assertEquals(1, consumedEvents.size());
        }
    }

    @Test
    void stoppingAnInFlightRequestLeavesSameAttemptDueForRecovery() throws Exception {
        var store = new FixtureStore("normal");
        var release = new CountDownLatch(1);
        Receipt inFlight;
        try (var stalledReceiver = new Receiver(body -> {
            release.await(5, TimeUnit.SECONDS);
            return 200;
        })) {
            try (var worker = dispatcher(store, stalledReceiver)) {
                worker.start();
                inFlight = stalledReceiver.take();
            } finally {
                release.countDown();
            }
            assertNull(store.results.peek());
        }
        try (var receiver = new Receiver(body -> 200); var worker = dispatcher(store, receiver)) {
            worker.start();
            var recovered = receiver.take();
            assertEquals("delivered", store.take().status());
            assertNewSignature(inFlight, recovered);
            assertEquals(1, JSON.readTree(recovered.body()).get("attempt").asInt());
        }
    }

    private static WebhookDispatcher dispatcher(FixtureStore store, Receiver receiver) {
        return new WebhookDispatcher(store, JSON, receiver.uri(), FIXTURE_KEY);
    }

    private static void assertSigned(Receipt receipt) throws Exception {
        assertEquals("POST", receipt.method());
        assertEquals("application/json", receipt.contentType());
        long timestamp = Long.parseLong(receipt.timestamp());
        assertTrue(Math.abs(Instant.now().getEpochSecond() - timestamp) < 10);
        var key = new SecretKeySpec(FIXTURE_KEY.getBytes(StandardCharsets.UTF_8), "HmacSHA256");
        var mac = Mac.getInstance("HmacSHA256");
        mac.init(key);
        mac.update((receipt.timestamp() + ".").getBytes(StandardCharsets.UTF_8));
        assertEquals("sha256=" + HexFormat.of().formatHex(mac.doFinal(receipt.body())),
                receipt.signature());

        var payload = JSON.readTree(receipt.body());
        assertEquals(BODY_FIELDS.size(), payload.size());
        for (String field : BODY_FIELDS) assertTrue(payload.has(field), field);
        assertTrue(payload.get("runId").isNull());
    }

    private static void assertNewSignature(Receipt first, Receipt second) throws IOException {
        assertNotEquals(first.signature(), second.signature());
        var firstBody = JSON.readTree(first.body());
        var secondBody = JSON.readTree(second.body());
        assertNotEquals(firstBody.get("nonce"), secondBody.get("nonce"));
        assertEquals(firstBody.get("eventId"), secondBody.get("eventId"));
        assertEquals(firstBody.get("deliveryId"), secondBody.get("deliveryId"));
    }

    private static final class FixtureStore implements OutboxStore {
        private final LinkedBlockingQueue<AttemptResult> results = new LinkedBlockingQueue<>();
        private final String scenario;
        private Instant dueAt = Instant.EPOCH;
        private int round = 1;
        private int attempt = 1;

        FixtureStore(String scenario) {
            this.scenario = scenario;
        }

        @Override
        public synchronized Optional<Envelope> nextDue(Instant now) {
            if (dueAt == null || dueAt.isAfter(now)) return Optional.empty();
            return Optional.of(new Envelope("event-1", "tenant", "subject", "workspace", null,
                    "WO-1001", "INC-123", "CRM-042", "APPROVED", scenario, "ab".repeat(16),
                    "delivery-" + round, round, attempt));
        }

        @Override
        public synchronized void record(Envelope envelope, AttemptResult result) {
            assertEquals(round, envelope.round());
            assertEquals(attempt, envelope.attempt());
            dueAt = result.dueAt();
            attempt++;
            results.add(result);
        }

        synchronized void queueReplay() {
            round++;
            attempt = 1;
            dueAt = Instant.now();
        }

        AttemptResult take() throws InterruptedException {
            var result = results.poll(6, TimeUnit.SECONDS);
            assertNotNull(result, "等待投递记录超时");
            return result;
        }
    }

    private record Receipt(
            String method, String contentType, String timestamp, String signature, byte[] body) {}

    @FunctionalInterface
    private interface Reply {
        int status(JsonNode body) throws InterruptedException;
    }

    private static final class Receiver implements AutoCloseable {
        private final HttpServer server;
        private final LinkedBlockingQueue<Receipt> requests = new LinkedBlockingQueue<>();

        Receiver(Reply reply) throws IOException {
            server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            server.createContext(ROUTE, exchange -> {
                try (exchange) {
                    var headers = exchange.getRequestHeaders();
                    byte[] body = exchange.getRequestBody().readAllBytes();
                    requests.add(new Receipt(exchange.getRequestMethod(), headers.getFirst("Content-Type"),
                            headers.getFirst("x-webhook-timestamp"),
                            headers.getFirst("x-webhook-signature"), body));
                    int status = reply.status(JSON.readTree(body));
                    if (status != 0) exchange.sendResponseHeaders(status, -1);
                } catch (InterruptedException error) {
                    Thread.currentThread().interrupt();
                }
            });
            server.start();
        }

        URI uri() {
            return URI.create("http://127.0.0.1:" + server.getAddress().getPort() + ROUTE);
        }

        Receipt take() throws InterruptedException {
            var receipt = requests.poll(6, TimeUnit.SECONDS);
            assertNotNull(receipt, "等待 Webhook 请求超时");
            return receipt;
        }

        @Override
        public void close() {
            server.stop(0);
        }
    }
}
