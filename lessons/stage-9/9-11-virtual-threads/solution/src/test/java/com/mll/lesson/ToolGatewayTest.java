package com.mll.lesson;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;

/** 你自己的测试，在练习目录里用 mvn test 运行。 */
class ToolGatewayTest {
    static final Duration LIMIT = Duration.ofSeconds(2);

    @Test
    void slowToolsRunTogether() throws Exception {
        Tool slow = new Tool("slow", "crm", input -> {
            Thread.sleep(300);
            return input;
        });
        ToolGateway gateway =
                new ToolGateway(List.of(slow), Map.of("crm", 5), LIMIT);
        long begin = System.nanoTime();
        List<ToolResult> results =
                gateway.runAll(
                        List.of(new ToolCall("slow", "a"), new ToolCall("slow", "b")));
        long millis = (System.nanoTime() - begin) / 1_000_000;
        assertEquals("b", results.get(1).text());
        assertTrue(millis < 550, "两个 300 毫秒的工具用了 " + millis + " 毫秒");
    }

    // region test-limit
    @Test
    void upstreamAllowsTwo() throws Exception {
        AtomicInteger inFlight = new AtomicInteger();
        AtomicInteger max = new AtomicInteger();
        Tool tool = new Tool("search", "notes", input -> {
            max.accumulateAndGet(inFlight.incrementAndGet(), Math::max);
            Thread.sleep(50);
            inFlight.decrementAndGet();
            return input;
        });
        ToolGateway gateway =
                new ToolGateway(List.of(tool), Map.of("notes", 2), LIMIT);
        ToolCall call = new ToolCall("search", "a");
        gateway.runAll(List.of(call, call, call, call));
        assertEquals(2, max.get());
    }
    // endregion test-limit

    // region test-timeout
    @Test
    void returnsAtTimeout() throws Exception {
        Tool stuck = new Tool("stuck", "crm", input -> {
            Thread.sleep(3000);
            return input;
        });
        ToolGateway gateway =
                new ToolGateway(
                        List.of(stuck),
                        Map.of("crm", 1),
                        Duration.ofMillis(200));
        long begin = System.nanoTime();
        List<ToolResult> results =
                gateway.runAll(List.of(new ToolCall("stuck", "a")));
        long millis = (System.nanoTime() - begin) / 1_000_000;
        assertEquals(ToolResult.Status.TIMED_OUT, results.get(0).status());
        assertTrue(millis < 1000, "限时 200 毫秒，用了 " + millis + " 毫秒");
    }
    // endregion test-timeout

    // region test-token
    @Test
    void waitingForTokenDoesNotPin() throws Exception {
        TokenCache cache = new TokenCache(() -> {
            Thread.sleep(500);
            return new Token("t1", Instant.MAX);
        }, Clock.systemUTC());
        int waiting = Runtime.getRuntime().availableProcessors() + 1;
        for (int i = 0; i < waiting; i++) {
            Thread.startVirtualThread(() -> {
                try {
                    cache.get();
                } catch (Exception e) {
                    throw new IllegalStateException(e);
                }
            });
        }
        long begin = System.nanoTime();
        Thread.startVirtualThread(() -> {}).join();
        long millis = (System.nanoTime() - begin) / 1_000_000;
        assertTrue(millis < 300, "无关的虚拟线程等了 " + millis + " 毫秒");
    }
    // endregion test-token
}
