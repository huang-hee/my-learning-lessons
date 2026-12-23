package com.mll.lesson;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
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

    // region test-stop
    @Test
    void timesOutAndFreesTheThread() throws Exception {
        Map<String, Tool> tools = Map.of("ok", args -> "好的", "stuck", args -> {
            Thread.sleep(60_000);
            return "";
        });
        Limits limits = new Limits(1, 8, Duration.ofMillis(300), LONG);
        try (ToolRunner runner = new ToolRunner(tools, limits)) {
            assertEquals(Status.TIMED_OUT, runner.runAll(List.of(call("a", "stuck"))).get(0).status());
            // 只有一个线程，上一个没有被打断的话，这一个轮不到
            assertEquals(Status.OK, runner.runAll(List.of(call("b", "ok"))).get(0).status());
        }
    }
    // endregion test-stop

    // region test-interrupt
    @Test
    void interruptingTheCallerCancelsTheTools() throws Exception {
        CountDownLatch started = new CountDownLatch(1);
        CountDownLatch toolStopped = new CountDownLatch(1);
        Tool stuck = args -> {
            started.countDown();
            try {
                Thread.sleep(60_000);
            } catch (InterruptedException e) {
                toolStopped.countDown();
                throw e;
            }
            return "";
        };
        try (ToolRunner runner = new ToolRunner(Map.of("stuck", stuck), new Limits(1, 8, LONG, LONG))) {
            Thread caller = Thread.currentThread();
            new Thread(() -> {
                try {
                    started.await();
                } catch (InterruptedException e) {
                    return;
                }
                caller.interrupt();
            }).start();
            assertThrows(InterruptedException.class, () -> runner.runAll(List.of(call("a", "stuck"))));
        }
        assertTrue(toolStopped.await(2, TimeUnit.SECONDS));
    }
    // endregion test-interrupt

    // region test-close
    @Test
    void closeWaitsForToolsInFlight() throws Exception {
        AtomicBoolean finished = new AtomicBoolean();
        CountDownLatch started = new CountDownLatch(1);
        Tool work = args -> {
            started.countDown();
            Thread.sleep(200);
            finished.set(true);
            return "";
        };
        ToolRunner runner = new ToolRunner(Map.of("work", work), new Limits(1, 8, LONG, LONG));
        runInBackground(runner, call("a", "work"));
        started.await();
        runner.close();
        assertTrue(finished.get());
    }
    // endregion test-close

    // region test-grace
    @Test
    void closeGivesUpAfterTheGracePeriod() throws Exception {
        CountDownLatch started = new CountDownLatch(1);
        Tool stuck = args -> {
            started.countDown();
            Thread.sleep(60_000);
            return "";
        };
        Limits limits = new Limits(1, 8, LONG, Duration.ofMillis(100));
        ToolRunner runner = new ToolRunner(Map.of("stuck", stuck), limits);
        Thread caller = runInBackground(runner, call("a", "stuck"), call("b", "stuck"));
        started.await();
        runner.close();
        caller.join(2000);
        assertEquals(Thread.State.TERMINATED, caller.getState());
    }

    private static Thread runInBackground(ToolRunner runner, ToolCall... calls) {
        Thread thread = new Thread(() -> {
            try {
                runner.runAll(List.of(calls));
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        });
        thread.start();
        return thread;
    }
    // endregion test-grace
}
