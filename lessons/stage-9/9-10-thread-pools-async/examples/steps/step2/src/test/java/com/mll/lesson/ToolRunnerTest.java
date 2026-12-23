package com.mll.lesson;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;

@Timeout(value = 10, unit = TimeUnit.SECONDS, threadMode = Timeout.ThreadMode.SEPARATE_THREAD)
class ToolRunnerTest {
    private static final Duration LONG = Duration.ofSeconds(5);

    private static ToolCall call(String id, String tool) {
        return new ToolCall(id, tool, "");
    }

    // region test-parallel
    @Test
    void runsTogetherAndKeepsOrder() throws Exception {
        CountDownLatch bothRunning = new CountDownLatch(2);
        Tool meet = args -> {
            bothRunning.countDown();
            // 两个工具要同时在执行，才能走过这一行
            return String.valueOf(bothRunning.await(2, TimeUnit.SECONDS));
        };
        try (ToolRunner runner = new ToolRunner(Map.of("meet", meet), new Limits(2, 8, LONG, LONG))) {
            List<ToolResult> results = runner.runAll(List.of(call("a", "meet"), call("b", "meet")));
            assertEquals(
                    List.of(new ToolResult("a", Status.OK, "true"), new ToolResult("b", Status.OK, "true")),
                    results);
        }
    }

    @Test
    void neverExceedsTheLimit() throws Exception {
        AtomicInteger running = new AtomicInteger();
        AtomicInteger most = new AtomicInteger();
        Tool count = args -> {
            most.accumulateAndGet(running.incrementAndGet(), Math::max);
            Thread.sleep(50);
            running.decrementAndGet();
            return "";
        };
        try (ToolRunner runner = new ToolRunner(Map.of("count", count), new Limits(2, 8, LONG, LONG))) {
            runner.runAll(List.of(
                    call("a", "count"), call("b", "count"), call("c", "count"), call("d", "count")));
        }
        assertEquals(2, most.get());
    }
    // endregion test-parallel

    // region test-partial
    @Test
    void oneFailureDoesNotSpoilTheRest() throws Exception {
        Map<String, Tool> tools = Map.of("ok", args -> "好的", "broken", args -> {
            throw new IllegalStateException("坏了");
        });
        try (ToolRunner runner = new ToolRunner(tools, new Limits(2, 8, LONG, LONG))) {
            List<ToolResult> results = runner.runAll(List.of(call("a", "broken"), call("b", "ok")));
            assertEquals(new ToolResult("a", Status.FAILED, "坏了"), results.get(0));
            assertEquals(new ToolResult("b", Status.OK, "好的"), results.get(1));
        }
    }

    @Test
    void rejectsWhatDoesNotFit() throws Exception {
        Tool slow = args -> {
            Thread.sleep(200);
            return "";
        };
        try (ToolRunner runner = new ToolRunner(Map.of("slow", slow), new Limits(1, 1, LONG, LONG))) {
            List<ToolResult> results = runner.runAll(
                    List.of(call("a", "slow"), call("b", "slow"), call("c", "slow")));
            assertEquals(
                    List.of(Status.OK, Status.OK, Status.REJECTED),
                    results.stream().map(ToolResult::status).toList());
        }
    }
    // endregion test-partial
}
