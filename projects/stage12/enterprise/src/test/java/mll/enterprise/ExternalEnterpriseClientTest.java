package mll.enterprise;

import static mll.enterprise.ExternalEnterpriseClient.APPROVAL_PATH;
import static mll.enterprise.ExternalEnterpriseClient.TOKEN_PATH;
import static mll.enterprise.ExternalEnterpriseClient.WRITE_SCOPE;
import static mll.enterprise.ExternalEnterpriseClient.basicAuthorization;
import static mll.enterprise.SimulatedEnterprise.CLIENT_ID;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTimeoutPreemptively;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.List;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class ExternalEnterpriseClientTest {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final String TEST_SECRET = "local test:+/密码";
    private static final String OWNER_FORM = "&tenant_id=tenant-a&subject_id=operator-a&workspace_id=desk-a";
    private static final String REQUEST = """
            {
                "owner":{"tenantId":"tenant-a","subjectId":"operator-a","workspaceId":"desk-a"},
                "operationId":"request 1","runId":"run-a","ticketId":"WO-1001",
                "title":"上海住宿超标复核","decision":"APPROVED"
            }
            """;

    @TempDir
    Path directory;

    @Test
    void verifiesClientCredentialsAndIssuesOnlyScopedAccessToken() throws Exception {
        try (var enterprise = simulated(new AdjustableClock()); var http = HttpClient.newHttpClient()) {
            var wrong = token(http, enterprise, basicAuthorization(CLIENT_ID, "wrong"), WRITE_SCOPE);
            assertEquals(401, wrong.statusCode());
            assertEquals("invalid_client", JSON.readTree(wrong.body()).get("error").asText());

            var wrongGrant = post(http, enterprise.address().resolve(TOKEN_PATH), "application/x-www-form-urlencoded",
                    basicAuthorization(CLIENT_ID, TEST_SECRET), "grant_type=refresh_token&scope=" + WRITE_SCOPE + OWNER_FORM);
            assertEquals(400, wrongGrant.statusCode());
            assertEquals("unsupported_grant_type", JSON.readTree(wrongGrant.body()).get("error").asText());
            assertEquals(400, token(http, enterprise, basicAuthorization(CLIENT_ID, TEST_SECRET), "admin").statusCode());

            var issued = token(http, enterprise, basicAuthorization(CLIENT_ID, TEST_SECRET), WRITE_SCOPE);
            assertEquals(200, issued.statusCode());
            assertEquals("no-store", issued.headers().firstValue("Cache-Control").orElseThrow());
            var grant = JSON.readTree(issued.body());
            assertEquals("Bearer", grant.get("token_type").asText());
            assertEquals(WRITE_SCOPE, grant.get("scope").asText());
            assertTrue(grant.get("expires_in").asInt() > 0);
            assertTrue(grant.hasNonNull("access_token"));
            assertFalse(grant.has("refresh_token"));
            assertFalse(issued.body().contains(TEST_SECRET));
        }
    }

    @Test
    void verifiesScopeAndEveryOwnerFieldBeforeWritingAnApproval() throws Exception {
        try (var enterprise = simulated(new AdjustableClock()); var http = HttpClient.newHttpClient()) {
            assertEquals(401, submit(http, enterprise, "missing", REQUEST).statusCode());
            String reader = accessToken(http, enterprise, "approvals:read");
            assertEquals(403, submit(http, enterprise, reader, REQUEST).statusCode());

            String writer = accessToken(http, enterprise, WRITE_SCOPE);
            for (String changed : List.of("tenant-a", "operator-a", "desk-a")) {
                assertEquals(403, submit(http, enterprise, writer, REQUEST.replace(changed, changed + "-other")).statusCode());
            }
            var accepted = submit(http, enterprise, writer, REQUEST);
            assertEquals(201, accepted.statusCode());
            assertEquals("INC-123", JSON.readTree(accepted.body()).get("externalId").asText());
            assertFalse(accepted.body().contains(writer));
            assertEquals(200, submit(http, enterprise, writer, REQUEST).statusCode());
        }
    }

    @Test
    void persistsIdempotentApprovalsAcrossRestartAndRejectsASecondReceiptForTheSameRun() throws Exception {
        var clock = new AdjustableClock();
        ExternalEnterpriseClient.Approval first;
        try (var enterprise = simulated(clock); var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var client = enterprise.client();
            first = create(client, "key with spaces", "run-1", "APPROVED");
            assertEquals(new ExternalEnterpriseClient.Approval("INC-123", "CRM-042", "APPROVED"), first);
            var concurrent = pool.invokeAll(List.of(
                    () -> create(client, "example", null, "APPROVED"),
                    () -> create(client, "example", null, "APPROVED")));
            assertEquals(concurrent.get(0).get(), concurrent.get(1).get());
        }
        try (var restarted = simulated(clock)) {
            var client = restarted.client();
            assertEquals(first, create(client, "key with spaces", "run-1", "APPROVED"));
            assertEquals(409, assertThrows(ExternalEnterpriseClient.Failure.class,
                    () -> create(client, "key with spaces", "run-1", "REJECTED")).status());
            assertEquals(409, assertThrows(ExternalEnterpriseClient.Failure.class,
                    () -> create(client, "different key", "run-1", "APPROVED")).status());
            var independent = client.create("tenant-b", "operator-a", "desk-a", "key with spaces",
                    "run-1", "WO-1001", "另一企业的工单", "REJECTED");
            assertEquals("INC-125", independent.externalId());
            assertEquals("REJECTED", independent.decision());
            assertNotEquals(independent, first);
        }
    }

    @Test
    void obtainsAnotherTokenWhenResourceRejectsAnExpiredCachedToken() throws Exception {
        var serverClock = new AdjustableClock();
        var clientClock = new AdjustableClock();
        try (var enterprise = simulated(serverClock); var http = HttpClient.newHttpClient();
                var client = new ExternalEnterpriseClient(enterprise.address(), CLIENT_ID, TEST_SECRET, clientClock)) {
            var original = create(client, "key", null, "APPROVED");
            String explicitlyIssued = accessToken(http, enterprise, WRITE_SCOPE);
            serverClock.advance(Duration.ofMinutes(1));
            var rejected = submit(http, enterprise, explicitlyIssued, REQUEST);
            assertEquals(401, rejected.statusCode());
            assertTrue(rejected.headers().firstValue("WWW-Authenticate").orElseThrow().contains("invalid_token"));
            assertEquals(original, create(client, "key", null, "APPROVED"));
            clientClock.advance(Duration.ofMinutes(1));
            assertEquals(original, create(client, "key", null, "APPROVED"));
            assertEquals("INC-124", create(client, "new key", null, "REJECTED").externalId());
        }
    }

    @Test
    void slowTokenExchangeOfOneTenantDoesNotDelayOthersAndRunsOnce() throws Exception {
        var exchanging = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var exchanges = new ConcurrentLinkedQueue<String>();
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            server.setExecutor(pool);
            server.createContext("/", exchange -> {
                String form = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
                String reply = "{\"externalId\":\"INC-1\",\"customerId\":\"CRM-1\",\"decision\":\"APPROVED\"}";
                if (exchange.getRequestURI().getPath().equals(TOKEN_PATH)) {
                    String tenant = form.replaceAll(".*&tenant_id=([^&]*)&.*", "$1");
                    exchanges.add(tenant);
                    if (tenant.equals("tenant-slow")) {
                        exchanging.countDown();
                        awaitQuietly(release);
                    }
                    reply = "{\"access_token\":\"token\",\"expires_in\":60,\"token_type\":\"Bearer\",\"scope\":\""
                            + WRITE_SCOPE + "\"}";
                }
                byte[] payload = reply.getBytes(StandardCharsets.UTF_8);
                exchange.sendResponseHeaders(200, payload.length);
                try (var body = exchange.getResponseBody()) {
                    body.write(payload);
                }
            });
            server.start();
            var address = URI.create("http://127.0.0.1:" + server.getAddress().getPort());
            try (var client = new ExternalEnterpriseClient(address, CLIENT_ID, TEST_SECRET, new AdjustableClock())) {
                create(client, "warm-up", null, "APPROVED");
                var slow = List.of(1, 2, 3).stream().map(ignored -> pool.submit(() -> {
                    client.connect("tenant-slow", "operator-a", "desk-a");
                    return null;
                })).toList();
                assertTrue(exchanging.await(2, TimeUnit.SECONDS));

                // 换令牌的请求最多等 3 秒，1 秒内返回说明没有等它。
                assertTimeoutPreemptively(Duration.ofSeconds(1), () -> {
                    create(client, "cached token", null, "APPROVED");
                    client.connect("tenant-new", "operator-a", "desk-a");
                });
                assertTrue(slow.stream().noneMatch(Future::isDone));

                release.countDown();
                for (var pending : slow) pending.get(3, TimeUnit.SECONDS);
                assertEquals(List.of("tenant-a", "tenant-slow", "tenant-new"), List.copyOf(exchanges));
            } finally {
                release.countDown();
                server.stop(0);
            }
        }
    }

    private static void awaitQuietly(CountDownLatch latch) {
        try {
            latch.await();
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
        }
    }

    private SimulatedEnterprise simulated(Clock clock) throws Exception {
        return new SimulatedEnterprise(directory.resolve("external.sqlite"), clock, TEST_SECRET);
    }

    private static ExternalEnterpriseClient.Approval create(
            ExternalEnterpriseClient client, String operation, String run, String decision)
            throws IOException, InterruptedException {
        return client.create("tenant-a", "operator-a", "desk-a", operation, run, "WO-1001", "上海住宿超标复核", decision);
    }

    private static String accessToken(HttpClient http, SimulatedEnterprise enterprise, String scope) throws Exception {
        var issued = token(http, enterprise, basicAuthorization(CLIENT_ID, TEST_SECRET), scope);
        assertEquals(200, issued.statusCode());
        return JSON.readTree(issued.body()).get("access_token").asText();
    }

    private static HttpResponse<String> token(HttpClient http, SimulatedEnterprise enterprise, String basic, String scope)
            throws IOException, InterruptedException {
        return post(http, enterprise.address().resolve(TOKEN_PATH), "application/x-www-form-urlencoded",
                basic, "grant_type=client_credentials&scope=" + scope + OWNER_FORM);
    }

    private static HttpResponse<String> submit(HttpClient http, SimulatedEnterprise enterprise, String token, String body)
            throws IOException, InterruptedException {
        return post(http, enterprise.address().resolve(APPROVAL_PATH), "application/json", "Bearer " + token, body);
    }

    private static HttpResponse<String> post(HttpClient http, URI address, String contentType, String authorization, String body)
            throws IOException, InterruptedException {
        return http.send(HttpRequest.newBuilder(address).timeout(Duration.ofSeconds(3))
                .header("Content-Type", contentType)
                .header("Authorization", authorization)
                .POST(HttpRequest.BodyPublishers.ofString(body))
                .build(), HttpResponse.BodyHandlers.ofString());
    }

    private static final class AdjustableClock extends Clock {
        private volatile Instant now = Instant.parse("2025-01-01T00:00:00Z");

        void advance(Duration duration) {
            now = now.plus(duration);
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return Clock.fixed(now, zone);
        }

        @Override
        public Instant instant() {
            return now;
        }
    }
}
