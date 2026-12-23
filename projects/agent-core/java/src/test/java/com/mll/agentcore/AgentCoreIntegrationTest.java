package com.mll.agentcore;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.JsonNode;
import com.mll.agentcore.domain.EventData;
import com.mll.agentcore.domain.Hashes;
import com.mll.agentcore.domain.Run;
import com.mll.agentcore.domain.RunEvent;
import com.mll.agentcore.domain.RunOutcome;
import com.mll.agentcore.domain.RunStatus;
import com.mll.agentcore.events.EventBus;
import com.mll.agentcore.events.RunEvents;
import com.mll.agentcore.service.ApiException;
import com.mll.agentcore.service.CreateRunRequest;
import com.mll.agentcore.service.RunService;
import com.mll.agentcore.store.EventStore;
import com.mll.agentcore.store.Json;
import com.mll.agentcore.store.NoteStore;
import com.mll.agentcore.store.RunStore;
import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.LongStream;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.RepeatedTest;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.support.TransactionTemplate;

/** 整个应用真的启动起来，端口、数据文件、模型服务都是测试自己的。 */
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@DirtiesContext
@Timeout(60)
class AgentCoreIntegrationTest {

    private static final String OWNER = Hashes.sha256("test-key");
    private static final FakeModel MODEL = new FakeModel();

    @TempDir static Path directory;

    @DynamicPropertySource
    static void settings(DynamicPropertyRegistry registry) {
        registry.add("API_KEYS", () -> "test-key");
        // 不受终端里 HOST 的影响：监听所有地址时，请求可能被占着同一个端口的别的程序接走
        registry.add("HOST", () -> "127.0.0.1");
        registry.add("PORT", () -> "0");
        registry.add("DB_PATH", () -> directory.resolve("test.db").toString());
        registry.add("LLM_BASE_URL", MODEL::baseUrl);
    }

    private final HttpClient http = HttpClient.newHttpClient();
    @LocalServerPort private int port;
    @Autowired private RunService service;
    @Autowired private RunStore runs;
    @Autowired private EventStore events;
    @Autowired private NoteStore notes;
    @Autowired private RunEvents runEvents;
    @Autowired private EventBus bus;
    @Autowired private Json json;
    @Autowired private TransactionTemplate transaction;

    @Test
    @DisplayName("HTTP 全流程：发起、事件流里等到确认、批准、笔记入库、任务完成")
    void approvesNote() throws Exception {
        MODEL.replyToolCall("save_note", "{\"title\":\"标题\",\"content\":\"内容\"}");
        MODEL.replyText("已保存");
        String runId = body(send("POST", "/v1/runs", "{\"input\":\"记一下\"}"), 201)
                .at("/run/id").asText();

        String noteId = null;
        for (JsonNode event : new EventReader(runId)) {
            if (event.path("type").asText().equals("tool.approval_required")) {
                String callId = event.at("/data/call_id").asText();
                body(send("POST", "/v1/runs/" + runId + "/approvals/" + callId,
                        "{\"decision\":\"approve\"}"), 200);
            }
            if (event.path("type").asText().equals("tool.completed")) {
                noteId = event.at("/data/result/note_id").asText();
            }
        }
        assertThat(body(send("GET", "/v1/notes/" + noteId, null), 200).at("/note/content").asText())
                .isEqualTo("内容");
        JsonNode run = body(send("GET", "/v1/runs/" + runId, null), 200).path("run");
        assertThat(run.path("status").asText()).isEqualTo("completed");
        assertThat(run.path("output").asText()).isEqualTo("已保存");
        assertThat(run.has("owner")).isFalse();
    }

    @Test
    @DisplayName("没有密钥返回 401 和 WWW-Authenticate")
    void requiresKey() throws Exception {
        HttpResponse<String> response = http.send(
                HttpRequest.newBuilder(uri("/v1/notes")).build(),
                HttpResponse.BodyHandlers.ofString());
        assertThat(response.statusCode()).isEqualTo(401);
        assertThat(response.headers().firstValue("WWW-Authenticate")).contains("Bearer");
    }

    @RepeatedTest(5)
    @DisplayName("20 个线程往同一个会话发起任务，只有一个成功")
    void onlyOneRunPerSession() throws Exception {
        MODEL.replyText("好");
        Run first = service.create(OWNER, new CreateRunRequest("你好", null, null)).run();
        awaitEnd(first.id());
        List<Object> results = together(20, () -> {
            try {
                return service.create(OWNER, new CreateRunRequest("继续", first.sessionId(), null));
            } catch (ApiException e) {
                return e.code();
            }
        });
        assertThat(results).filteredOn("session_busy"::equals).hasSize(19);
        String runId = runs.unfinishedIds().getFirst();
        service.cancel(OWNER, runId);
    }

    @RepeatedTest(20)
    @DisplayName("取消和完成同时发生：终态事件恰好一个，而且是最后一个")
    void singleTerminalEvent() throws Exception {
        String runId = service.create(OWNER, new CreateRunRequest("你好", null, null)).run().id();
        AtomicInteger turn = new AtomicInteger();
        together(2, () -> turn.getAndIncrement() == 0
                ? service.cancel(OWNER, runId)
                : runEvents.finish(runId, new RunOutcome.Completed("好", false)));
        List<RunEvent> all = events.listAfter(runId, 0, 100);
        assertThat(all).filteredOn(RunEvent::terminal).containsExactly(all.getLast());
        assertThat(runs.get(runId).lastSeq()).isEqualTo(all.getLast().seq());
    }

    @Test
    @DisplayName("事务回滚：事件没写进去，订阅者收不到通知，执行器也不会去执行不存在的任务")
    void rollbackSendsNothing() throws Exception {
        String runId = service.create(OWNER, new CreateRunRequest("你好", null, null)).run().id();
        while (runs.get(runId).status() == RunStatus.QUEUED) {
            Thread.sleep(5);
        }
        try (EventBus.Subscription subscription = bus.subscribe(runId)) {
            // 把可能刚到的 run.started 通知用掉
            subscription.await(Duration.ofMillis(200));
            assertThatThrownBy(() -> transaction.executeWithoutResult(status -> {
                runEvents.finish(runId, new RunOutcome.Cancelled());
                throw new IllegalStateException("后面的写入失败");
            })).hasMessage("后面的写入失败");
            assertThat(subscription.await(Duration.ofMillis(200))).isFalse();
        }
        assertThat(runs.get(runId).status()).isEqualTo(RunStatus.RUNNING);
        service.cancel(OWNER, runId);
        assertThat(bus.subscriberCount(runId)).isZero();
    }

    /** 补发还没结束时任务一直在产生事件。限时比 15 秒的心跳短：靠心跳才补上的也算失败。 */
    @RepeatedTest(5)
    @Timeout(10)
    @DisplayName("补发期间任务继续产生事件：每条连接收到的序号从游标之后开始，连续、不重复，直到终态")
    void replayWhileRunning() throws Exception {
        String runId = runningRunWithEvents(250);
        try (ExecutorService threads = Executors.newVirtualThreadPerTaskExecutor()) {
            Future<?> writer = threads.submit(() -> {
                appendDeltas(runId, 600);
                return runEvents.finish(runId, new RunOutcome.Completed("好", false));
            });
            // 0 是首次连接；99、100、101 在一页的边界两侧；251 是写入开始前的最后一个
            List<Future<List<Long>>> readers = new ArrayList<>();
            List<Long> cursors = List.of(0L, 1L, 99L, 100L, 101L, 251L);
            for (int round = 0; round < 4; round++) {
                for (long cursor : cursors) {
                    readers.add(threads.submit(() -> receivedAfter(runId, cursor)));
                }
                Thread.sleep(20);
            }
            writer.get();
            long last = runs.get(runId).lastSeq();
            for (int i = 0; i < readers.size(); i++) {
                assertThat(readers.get(i).get()).isEqualTo(
                        LongStream.rangeClosed(cursors.get(i % cursors.size()) + 1, last)
                                .boxed().toList());
            }
        }
    }

    @RepeatedTest(20)
    @Timeout(10)
    @DisplayName("任务在补发途中结束：终态事件仍然收到，连接随后关闭")
    void runEndsDuringReplay() throws Exception {
        String runId = runningRunWithEvents(150);
        List<Object> results = together(9, new Callable<>() {
            private final AtomicInteger turn = new AtomicInteger();

            @Override
            public Object call() throws Exception {
                return turn.getAndIncrement() == 0
                        ? runEvents.finish(runId, new RunOutcome.Completed("好", false))
                        : receivedAfter(runId, 100);
            }
        });
        // 1 个 run.started、150 个 message.delta、1 个 run.completed
        List<Long> expected = LongStream.rangeClosed(101, 152).boxed().toList();
        assertThat(results).filteredOn(List.class::isInstance).hasSize(8).containsOnly(expected);
    }

    /** 一个正在等模型回复的任务，事件流里已经有 run.started 和 count 个 message.delta。 */
    private String runningRunWithEvents(int count) throws InterruptedException {
        String runId = service.create(OWNER, new CreateRunRequest("你好", null, null)).run().id();
        while (runs.get(runId).status() == RunStatus.QUEUED) {
            Thread.sleep(5);
        }
        appendDeltas(runId, count);
        return runId;
    }

    private void appendDeltas(String runId, int count) {
        for (int i = 0; i < count; i++) {
            runEvents.append(runId, new EventData.MessageDelta("msg_1", "字"));
        }
    }

    private List<Long> receivedAfter(String runId, long cursor) throws Exception {
        List<Long> received = new ArrayList<>();
        for (JsonNode event : new EventReader(runId, cursor)) {
            received.add(event.path("seq").asLong());
        }
        return received;
    }

    private void awaitEnd(String runId) throws InterruptedException {
        while (!runs.get(runId).status().terminal()) {
            Thread.sleep(5);
        }
    }

    /** 让几个线程尽量在同一刻执行同一段代码，返回全部结果。 */
    private static <T> List<T> together(int count, Callable<T> work) throws Exception {
        CountDownLatch go = new CountDownLatch(1);
        try (ExecutorService threads = Executors.newVirtualThreadPerTaskExecutor()) {
            List<Future<T>> futures = new ArrayList<>();
            for (int i = 0; i < count; i++) {
                futures.add(threads.submit(() -> {
                    go.await();
                    return work.call();
                }));
            }
            go.countDown();
            List<T> results = new ArrayList<>();
            for (Future<T> future : futures) {
                results.add(future.get());
            }
            return results;
        }
    }

    private URI uri(String path) {
        return URI.create("http://127.0.0.1:" + port + path);
    }

    private HttpResponse<String> send(String method, String path, String body) throws Exception {
        return http.send(HttpRequest.newBuilder(uri(path))
                        .header("Authorization", "Bearer test-key")
                        .method(method, body == null
                                ? HttpRequest.BodyPublishers.noBody()
                                : HttpRequest.BodyPublishers.ofString(body))
                        .build(),
                HttpResponse.BodyHandlers.ofString());
    }

    private JsonNode body(HttpResponse<String> response, int status) throws Exception {
        assertThat(response.statusCode()).as(response.body()).isEqualTo(status);
        return json.parse(response.body());
    }

    /** 逐个读出事件，直到服务端关闭连接。 */
    private final class EventReader implements Iterable<JsonNode> {

        private final BufferedReader lines;

        EventReader(String runId) throws Exception {
            this(runId, 0);
        }

        EventReader(String runId, long cursor) throws Exception {
            HttpResponse<InputStream> response = http.send(
                    HttpRequest.newBuilder(uri("/v1/runs/" + runId + "/events"))
                            .header("Authorization", "Bearer test-key")
                            .header("Last-Event-ID", String.valueOf(cursor))
                            .build(),
                    HttpResponse.BodyHandlers.ofInputStream());
            assertThat(response.statusCode()).isEqualTo(200);
            lines = new BufferedReader(
                    new InputStreamReader(response.body(), StandardCharsets.UTF_8));
        }

        @Override
        public Iterator<JsonNode> iterator() {
            return lines.lines()
                    .filter(line -> line.startsWith("data: "))
                    .map(line -> json.read(line.substring(6), JsonNode.class))
                    .iterator();
        }
    }
}
