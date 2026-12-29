package com.mll.lesson;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.net.http.HttpClient;
import java.time.Clock;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/** 你自己的测试，用 mvn -q test 运行。判题不看它，可以随意增减。 */
class ConnectorTest {
    private static final Scope LIN = new Scope("travel", "lin", "shanghai");
    private static final Registration APP = new Registration("travel-app", "p@ss:word+1%");
    private static final Command ISSUE = new Command("incidents", ResourceKind.ISSUE, "WO-1001",
            new Content("上海住宿超标复核", "超过上限 30 元"));

    private SimulatedEnterprise enterprise;
    private HttpClient http;
    private TokenClient tokens;
    private ConnectorService service;

    @BeforeEach
    void start() throws Exception {
        enterprise = new SimulatedEnterprise(Map.of(APP.clientId(), APP.clientSecret()));
        http = HttpClient.newBuilder().proxy(HttpClient.Builder.NO_PROXY).build();
        tokens = new TokenClient(enterprise.baseUrl().resolve("/oauth/token"), http, Clock.systemUTC());
        service = new ConnectorService(Set.of(new Grant(LIN, "incidents", ResourceKind.ISSUE)),
                Map.of(new ConnectorKey("travel", "incidents"), APP),
                new EnterpriseClient(enterprise.baseUrl(), http, tokens));
    }

    @AfterEach
    void stop() {
        http.close();
        enterprise.close();
    }

    @Test
    void exchangesCredentialsForToken() throws Exception {
        assertEquals("demo-token-1", tokens.exchange(APP, "issues:write").value());
        assertThrows(EnterpriseException.class,
                () -> tokens.exchange(new Registration("travel-app", "wrong"), "issues:write"));
    }

    @Test
    void reusesCachedToken() throws Exception {
        tokens.tokenFor(APP, "issues:write");
        tokens.tokenFor(APP, "issues:write");
        assertEquals(1, enterprise.requests().size());
    }

    @Test
    void createsOneIssueForRepeatedPush() throws Exception {
        assertEquals(Status.CREATED, service.link(LIN, ISSUE).status());
        assertEquals(Status.REPLAYED, service.link(LIN, ISSUE).status());
        assertEquals(1, enterprise.createdCount());
    }
}
