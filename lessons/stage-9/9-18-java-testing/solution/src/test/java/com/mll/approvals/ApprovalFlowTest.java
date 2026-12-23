package com.mll.approvals;

// region imports
import static com.mll.approvals.Approval.Status.APPROVED;
import static com.mll.approvals.Approval.Status.DENIED;
import static com.mll.approvals.Approval.Status.PENDING;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.verify;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
// endregion imports

/** 整个应用加真实的数据库：SQL 对不对，各层接起来通不通。 */
// region database
@SpringBootTest(
        webEnvironment = WebEnvironment.RANDOM_PORT,
        properties = "server.address=127.0.0.1")
class ApprovalFlowTest {
    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", TempPostgres::url);
        registry.add("spring.datasource.username", TempPostgres::user);
        registry.add("spring.datasource.password", TempPostgres::password);
    }
    // endregion database

    // region setup
    @Autowired
    private ApprovalService service;

    @Autowired
    private ApprovalStore store;

    @Autowired
    private JdbcClient jdbc;

    @Autowired
    private TestRestTemplate http;

    @MockitoBean
    private RunResumer resumer;

    @BeforeEach
    void clean() {
        jdbc.sql("truncate approvals").update();
    }
    // endregion setup

    // region flow
    @Test
    @DisplayName("从 HTTP 到数据库走一遍：批准以后运行继续，列表里不再有它")
    void approveOverHttp() {
        Approval approval = service.request("r1", "ada", "delete_file");
        assertThat(store.find(approval.id())).contains(approval);

        var headers = new HttpHeaders();
        headers.set("X-User-Id", "ada");
        var response = http.exchange(
                "/api/approvals/{id}/decision",
                HttpMethod.POST,
                new HttpEntity<>(Map.of("approved", true), headers),
                Approval.class,
                approval.id());

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(store.find(approval.id())).contains(approval.with(APPROVED));
        assertThat(service.pending("ada")).isEmpty();
        verify(resumer).resume("r1", true);
    }
    // endregion flow

    // region race
    @Test
    @DisplayName("八个线程同时决定同一条，只有一个改得到")
    void onlyOneDecisionWins() throws Exception {
        Approval approval = service.request("r1", "ada", "delete_file");
        var start = new CountDownLatch(1);
        List<Future<Boolean>> results = new ArrayList<>();
        try (ExecutorService threads = Executors.newFixedThreadPool(8)) {
            for (int i = 0; i < 8; i++) {
                Approval.Status wanted = i % 2 == 0 ? APPROVED : DENIED;
                results.add(threads.submit(() -> {
                    start.await();
                    return store.decide(approval.id(), wanted);
                }));
            }
            start.countDown();
        }
        assertThat(results).filteredOn(Future::resultNow).hasSize(1);
    }
    // endregion race

    // region pending
    @Test
    @DisplayName("待审批列表只有自己的、没决定的、没过期的，快到期的在前")
    void pendingList() {
        Instant now = Instant.parse("2026-01-02T12:00:00Z");
        Approval later = insert("later", "ada", now.plusSeconds(60));
        Approval sooner = insert("sooner", "ada", now.plusSeconds(1));
        insert("expired", "ada", now);
        insert("of-bob", "bob", now.plusSeconds(60));
        insert("denied", "ada", now.plusSeconds(60));
        store.decide("denied", DENIED);

        assertThat(store.pending("ada", now)).containsExactly(sooner, later);
    }

    private Approval insert(String id, String owner, Instant expiresAt) {
        var approval = new Approval(
                id, "run-" + id, owner, "delete_file", PENDING, expiresAt);
        store.insert(approval);
        return approval;
    }
    // endregion pending
}
