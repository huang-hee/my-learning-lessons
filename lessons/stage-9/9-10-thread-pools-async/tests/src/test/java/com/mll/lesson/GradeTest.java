package com.mll.lesson;

import java.io.IOException;
import java.nio.channels.spi.AbstractInterruptibleChannel;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.locks.LockSupport;
import mll.lessonkit.Grade;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

class GradeTest {
    private static final Duration LONG = Duration.ofSeconds(4);

    /** 标准库给超时计时用的线程全程只有一个，先启动它，免得算成练习代码留下的。 */
    @BeforeAll
    static void startTimerThread() {
        new CompletableFuture<Void>().completeOnTimeout(null, 1, TimeUnit.MILLISECONDS).join();
    }

    @Test
    @DisplayName("runAll 按传入的顺序返回结果，和谁先做完无关")
    void keepsOrder() throws Exception {
        List<CountDownLatch> done =
                List.of(new CountDownLatch(1), new CountDownLatch(1), new CountDownLatch(1));
        Thread[] workers = new Thread[3];
        // 后一个做完，前一个才开始往下走：完成的顺序正好和传入的相反
        Tool reversed = args -> {
            int index = Integer.parseInt(args);
            workers[index] = Thread.currentThread();
            if (index < 2 && done.get(index + 1).await(1, TimeUnit.SECONDS)) {
                gradeUntilStopped(workers[index + 1]); // 停下来了，说明后一个的结果已经交出去
            }
            done.get(index).countDown();
            return "结果 " + args;
        };
        List<ToolCall> calls = new ArrayList<>();
        List<ToolResult> expected = new ArrayList<>();
        for (int i = 0; i < 3; i++) {
            calls.add(new ToolCall("c" + i, "reversed", String.valueOf(i)));
            expected.add(new ToolResult("c" + i, Status.OK, "结果 " + i));
        }
        List<ToolResult> actual =
                gradeRun(Map.of("reversed", reversed), new Limits(3, 8, LONG, LONG), calls);
        Grade.equal("三个调用做完的先后和传入的相反，返回的结果不对", expected, actual);
    }

    @Test
    @DisplayName("同时执行的工具不超过 maxConcurrent 个，有这么多调用时会用满它")
    void respectsTheLimit() throws Exception {
        int limit = 3;
        AtomicInteger running = new AtomicInteger();
        AtomicInteger most = new AtomicInteger();
        CountDownLatch full = new CountDownLatch(limit);
        CountDownLatch over = new CountDownLatch(limit + 1);
        Tool count = args -> {
            most.accumulateAndGet(running.incrementAndGet(), Math::max);
            full.countDown();
            over.countDown();
            // 等到同时有三个；再等等看会不会有第四个挤进来，来了就不用再等
            full.await(1, TimeUnit.SECONDS);
            over.await(250, TimeUnit.MILLISECONDS);
            running.decrementAndGet();
            return "";
        };
        List<ToolResult> results =
                gradeRun(Map.of("count", count), new Limits(limit, 8, LONG, LONG), gradeCalls("count", 9));
        Grade.equal("maxConcurrent 是 3，一次来 9 个调用，同时执行的最多个数不对", limit, most.get());
        Grade.equal("排队放得下 8 个，9 个调用应当全部成功", gradeStatuses(9, Status.OK), gradeStatuses(results));
    }

    @Test
    @DisplayName("两批调用同时来，合计也不超过 maxConcurrent 个，后一批不用等前一批做完")
    void sharesTheLimit() throws Exception {
        GradeBlocker blocker = new GradeBlocker();
        ToolRunner runner = new ToolRunner(Map.of("block", blocker), new Limits(3, 8, LONG, LONG));
        try {
            // 第一批占住两个线程不放，再来第二批，这时正好还空着一个
            GradeCaller first = new GradeCaller(runner, gradeCalls("block", 2));
            blocker.untilRunning(2, "第一批有 2 个调用，应当都在执行");
            GradeCaller second = new GradeCaller(runner, gradeCalls("block", 4));
            blocker.untilRunning(3, "maxConcurrent 是 3，第一批占着 2 个，第二批应当马上用上空着的那 1 个");
            second.untilWaiting();
            // 再等等看会不会有第四个挤进来，来了就不用再等
            for (int i = 0; i < 30 && blocker.started.get() <= 3; i++) Thread.sleep(10);
            Grade.equal(
                    "maxConcurrent 是 3，一个线程用 runAll 执行 2 个调用，另一个线程同时执行 4 个，正在执行的合计个数不对",
                    3,
                    blocker.started.get());
            blocker.release();
            String note = "两个线程同时调用 runAll，不应当抛出异常";
            Grade.equal("第一批的状态不对", gradeStatuses(2, Status.OK), gradeStatuses(first.result(note)));
            Grade.equal("第二批的状态不对", gradeStatuses(4, Status.OK), gradeStatuses(second.result(note)));
        } finally {
            blocker.release();
            runner.close();
        }
    }

    @Test
    @DisplayName("工具在名字以 tool- 开头的线程上执行，不占用公共线程池")
    void namesThreads() throws Exception {
        Set<String> names = ConcurrentHashMap.newKeySet();
        CountDownLatch both = new CountDownLatch(2);
        Tool name = args -> {
            names.add(Thread.currentThread().getName());
            both.countDown();
            both.await(1, TimeUnit.SECONDS);
            return "";
        };
        gradeRun(Map.of("name", name), new Limits(2, 8, LONG, LONG), gradeCalls("name", 2));
        for (String each : names) {
            Grade.check(each.startsWith("tool-"), "执行工具的线程名字不对", "以 tool- 开头，比如 tool-1", each);
        }
        Grade.equal("两个工具同时在执行，应当是两个名字不同的线程", 2, names.size());
    }

    @Test
    @DisplayName("工具抛出异常时得到 FAILED 和原因，没有这个工具也是 FAILED，其余照常完成")
    void reportsFailures() throws Exception {
        Map<String, Tool> tools = Map.of(
                "ok", args -> "好的",
                "unchecked", args -> {
                    throw new IllegalStateException("搜索服务返回 500");
                },
                "checked", args -> {
                    throw new IOException("连接断开");
                });
        List<ToolCall> calls = List.of(
                new ToolCall("c1", "unchecked", ""),
                new ToolCall("c2", "ok", ""),
                new ToolCall("c3", "checked", ""),
                new ToolCall("c4", "missing", ""),
                new ToolCall("c5", "ok", ""));
        List<ToolResult> results = Grade.doesNotThrow(
                "五个调用里有的工具会抛出异常，runAll 不应当跟着抛",
                () -> gradeRun(tools, new Limits(2, 8, LONG, LONG), calls));
        Grade.equal(
                "五个调用的状态不对：1 和 3 的工具抛异常，4 没有这个工具",
                List.of(Status.FAILED, Status.OK, Status.FAILED, Status.FAILED, Status.OK),
                gradeStatuses(results));
        Grade.check(
                String.valueOf(results.get(0).output()).contains("搜索服务返回 500"),
                "工具抛出的异常信息是「搜索服务返回 500」，FAILED 的 output 里没有",
                "包含「搜索服务返回 500」",
                results.get(0).output());

        Map<String, Tool> worse = Map.of(
                "error", args -> {
                    throw new NoClassDefFoundError("com/example/Missing");
                },
                "silent", args -> {
                    throw new NullPointerException();
                });
        List<ToolResult> others = gradeRun(
                worse,
                new Limits(2, 8, Duration.ofSeconds(2), LONG),
                List.of(new ToolCall("c1", "error", ""), new ToolCall("c2", "silent", "")));
        Grade.equal(
                "工具抛出的不是 Exception 而是 Error，应当马上得到 FAILED，不能让调用方等到超时",
                Status.FAILED,
                others.get(0).status());
        Grade.check(
                String.valueOf(others.get(0).output()).contains("com/example/Missing"),
                "工具抛出 NoClassDefFoundError(\"com/example/Missing\")，FAILED 的 output 里没有原因",
                "包含「com/example/Missing」",
                others.get(0).output());
        Grade.equal("工具抛出 new NullPointerException()，状态不对", Status.FAILED, others.get(1).status());
        String reason = others.get(1).output();
        Grade.check(
                reason != null && !reason.isBlank() && !reason.equals("null"),
                "工具抛出的 new NullPointerException() 没有说明文字，output 里也要看得出是什么异常",
                "比如 java.lang.NullPointerException",
                reason);
    }

    @Test
    @DisplayName("线程和队列都满了时，放不下的得到 REJECTED，已经接下的照常完成")
    void rejectsOverflow() throws Exception {
        GradeBlocker blocker = new GradeBlocker();
        Limits limits = new Limits(2, 1, LONG, LONG);
        try (ToolRunner runner = new ToolRunner(Map.of("block", blocker), limits)) {
            GradeCaller caller = new GradeCaller(runner, gradeCalls("block", 5));
            blocker.untilRunning(2);
            caller.untilWaiting();
            blocker.release();
            List<ToolResult> results =
                    caller.result("同时执行 2 个、排队 1 个，一次来 5 个调用，runAll 不应当抛出异常");
            List<Status> expected =
                    List.of(Status.OK, Status.OK, Status.OK, Status.REJECTED, Status.REJECTED);
            Grade.equal("同时执行 2 个、排队 1 个，一次来 5 个调用，状态不对", expected, gradeStatuses(results));
        }
        gradeOverflowAcrossBatches();
    }

    /** 名额是几批合用的：前一批占住线程和一格队列，后一批只剩下一格。 */
    private static void gradeOverflowAcrossBatches() throws Exception {
        GradeBlocker blocker = new GradeBlocker();
        ToolRunner runner = new ToolRunner(Map.of("block", blocker), new Limits(2, 2, LONG, LONG));
        try {
            GradeCaller first = new GradeCaller(runner, gradeCalls("block", 3));
            blocker.untilRunning(2);
            first.untilWaiting();
            GradeCaller second = new GradeCaller(runner, gradeCalls("block", 3));
            second.untilWaiting();
            blocker.release();
            String note = "两批调用同时来，runAll 不应当抛出异常";
            Grade.equal(
                    "第一批 3 个，2 个执行、1 个排队，状态不对",
                    gradeStatuses(3, Status.OK),
                    gradeStatuses(first.result(note)));
            Grade.equal(
                    "同时执行 2 个、排队 2 个，第一批 3 个还没做完，第二批又来 3 个，只剩一格能排队，状态不对",
                    List.of(Status.OK, Status.REJECTED, Status.REJECTED),
                    gradeStatuses(second.result(note)));
        } finally {
            blocker.release();
            runner.close();
        }
    }

    @Test
    @DisplayName("超过 timeout 的调用得到 TIMED_OUT，排队的时间也算，正在执行的工具被中断，线程空出来给后面的调用")
    void timesOut() throws Exception {
        GradeBlocker blocker = new GradeBlocker();
        Map<String, Tool> tools = Map.of("block", blocker, "ok", args -> "好的");
        Limits limits = new Limits(2, 8, Duration.ofMillis(800), LONG);
        ToolRunner runner = new ToolRunner(tools, limits);
        try {
            List<ToolResult> results = Grade.within(
                    Duration.ofSeconds(3), "timeout 是 800 毫秒，runAll 一直没有返回", () ->
                            runner.runAll(List.of(new ToolCall("c1", "ok", ""), new ToolCall("c2", "block", ""))));
            Grade.equal(
                    "一个很快做完，一个一直不返回，timeout 是 800 毫秒，状态不对",
                    List.of(Status.OK, Status.TIMED_OUT),
                    gradeStatuses(results));
            blocker.untilInterrupted(1, "调用已经超时，工具却没有被中断，还占着线程");

            // 把线程都占住再超时一次，后面的调用仍然要有线程可用
            runner.runAll(gradeCalls("block", 2));
            List<ToolResult> next = runner.runAll(gradeCalls("ok", 2));
            Grade.equal("上一批都超时了，后面的调用应当照常执行", gradeStatuses(2, Status.OK), gradeStatuses(next));
        } finally {
            blocker.release();
            runner.close();
        }
        gradeQueueingCounts();
    }

    /**
     * 只有一个线程，来 4 个不返回的调用：时间从提交算起，600 毫秒时一起超时。
     * 排队不算在内、或者逐个重新计时的写法至少要 2400 毫秒，限在 1700 毫秒，离两边都很远。
     */
    private static void gradeQueueingCounts() throws Exception {
        GradeBlocker blocker = new GradeBlocker();
        Limits limits = new Limits(1, 8, Duration.ofMillis(600), LONG);
        ToolRunner runner = new ToolRunner(Map.of("block", blocker), limits);
        try {
            List<ToolResult> results = Grade.within(
                    Duration.ofMillis(1700),
                    "只有 1 个线程，一次来 4 个不返回的调用，timeout 是 600 毫秒，从提交算起、包括排队，应当一起超时",
                    () -> runner.runAll(gradeCalls("block", 4)));
            Grade.equal(
                    "只有 1 个线程，一次来 4 个不返回的调用，1 个在执行、3 个在排队，都超过了 timeout，状态不对",
                    gradeStatuses(4, Status.TIMED_OUT),
                    gradeStatuses(results));
        } finally {
            blocker.release();
            runner.close();
        }
    }

    @Test
    @DisplayName("runAll 等待时被中断，抛出 InterruptedException，没做完的调用一起取消")
    void callerInterrupted() throws Exception {
        GradeBlocker blocker = new GradeBlocker();
        ToolRunner runner = new ToolRunner(Map.of("block", blocker), new Limits(2, 8, LONG, LONG));
        try {
            GradeCaller caller = new GradeCaller(runner, gradeCalls("block", 3));
            blocker.untilRunning(2);
            caller.untilWaiting();
            caller.interrupt();
            caller.join(2000);
            String note = "线程正在 runAll 里等，对它调用了 interrupt()";
            Grade.check(!caller.isAlive(), note, "2 秒内抛出 InterruptedException", "还在等");
            Grade.throwsException(InterruptedException.class, note, () -> caller.result(null));
            Grade.check(
                    !caller.flagLeft,
                    "runAll 已经抛出了 InterruptedException，又把中断标志补了回去（9.9：两种处理办法只选一种）",
                    "抛出之后标志是 false",
                    "标志是 true");
            blocker.untilInterrupted(2, "runAll 被中断了，正在执行的两个工具应当跟着被中断");
            // 空出来的线程停下来以后，排队的那个有没有被取走就定了
            for (Thread worker : blocker.workers) gradeUntilStopped(worker);
            // 恰好在取消途中被取走也可以，只要它也被中断
            Grade.eventually(
                    Duration.ofSeconds(1),
                    "runAll 被中断了，排队的第 3 个调用也应当取消，还在执行的工具个数不对",
                    "0 个",
                    () -> blocker.started.get() - blocker.interrupted.get() + " 个",
                    text -> text.equals("0 个"));
        } finally {
            blocker.release();
            runner.close();
        }
    }

    @Test
    @DisplayName("close 等已经接下的调用做完，它们照常得到结果")
    void closeWaits() throws Exception {
        GradeBlocker blocker = new GradeBlocker();
        ToolRunner runner = new ToolRunner(Map.of("block", blocker), new Limits(1, 8, LONG, LONG));
        GradeCaller caller = new GradeCaller(runner, gradeCalls("block", 2));
        blocker.untilRunning(1);
        caller.untilWaiting();
        Thread closing = new Thread(runner::close, "closing");
        closing.setDaemon(true);
        closing.start();
        gradeUntilStopped(closing);
        boolean returnedEarly = !closing.isAlive();
        blocker.release();
        Grade.check(!returnedEarly, "一个工具在执行、一个在排队，close 应当等它们做完", "停在 close 里等", "立刻返回了");
        List<ToolResult> results = caller.result("关闭时一个在执行、一个在排队，runAll 不应当抛出异常");
        Grade.equal(
                "关闭时一个在执行、一个在排队，宽限期内都能做完，状态不对",
                gradeStatuses(2, Status.OK),
                gradeStatuses(results));
        closing.join(2000);
        Grade.check(!closing.isAlive(), "工具都做完了，close 应当返回", "2 秒内返回", "还在等");
    }

    @Test
    @DisplayName("超过 grace 还没做完，close 中断它们，runAll 跟着返回 CANCELLED，之后一个线程都不剩")
    void closeGivesUp() throws Exception {
        // 中断以后，close 和工具线程谁先写下结果是碰运气的。让工具线程先写，它写的状态不对就一定看得见
        GradeBlocker blocker = new GradeBlocker(true);
        // timeout 远大于这条用例的限时，等结果的人不能指望超时来救
        Limits limits = new Limits(2, 8, Duration.ofSeconds(60), Duration.ofMillis(200));
        Grade.noThreadsLeft("close 返回之后，线程还没有退出", () -> {
            ToolRunner runner = new ToolRunner(Map.of("block", blocker), limits);
            GradeCaller caller = new GradeCaller(runner, gradeCalls("block", 3));
            blocker.untilRunning(2);
            caller.untilWaiting();
            Grade.equal("还没有调用 close，被中断的工具个数不对", 0, blocker.interrupted.get());
            Grade.within(Duration.ofSeconds(3), "grace 是 200 毫秒，close 一直没有返回", runner::close);
            blocker.untilInterrupted(2, "已经超过 grace，正在执行的两个工具应当被中断");
            caller.join(1500);
            Grade.check(
                    !caller.isAlive(),
                    "close 已经返回，等在 runAll 里的线程却没有返回（排队的调用也要有个结果）",
                    "runAll 返回",
                    "还在等");
            Grade.equal(
                    "关闭时两个在执行、一个在排队，超过 grace 都没做完，状态不对",
                    gradeStatuses(3, Status.CANCELLED),
                    gradeStatuses(caller.result("close 已经放弃没做完的调用，runAll 不应当抛出异常")));
        });
    }

    private static List<ToolCall> gradeCalls(String tool, int count) {
        List<ToolCall> calls = new ArrayList<>();
        for (int i = 1; i <= count; i++) calls.add(new ToolCall("c" + i, tool, ""));
        return calls;
    }

    private static List<ToolResult> gradeRun(Map<String, Tool> tools, Limits limits, List<ToolCall> calls)
            throws Exception {
        ToolRunner runner = new ToolRunner(tools, limits);
        try {
            return Grade.within(LONG, "runAll 一直没有返回", () -> runner.runAll(calls));
        } finally {
            runner.close();
        }
    }

    private static List<Status> gradeStatuses(List<ToolResult> results) {
        return results.stream().map(ToolResult::status).toList();
    }

    private static List<Status> gradeStatuses(int count, Status status) {
        return Collections.nCopies(count, status);
    }

    /** 等到线程停下来：在等锁、等下一个任务，或者已经结束。连着几次都停着才算；最多等 2 秒，由后面的检查说明原因。 */
    private static void gradeUntilStopped(Thread thread) throws InterruptedException {
        if (thread == Thread.currentThread()) return;
        long deadline = System.nanoTime() + Duration.ofSeconds(2).toNanos();
        int calm = 0;
        while (calm < 5 && thread.isAlive() && System.nanoTime() < deadline) {
            Thread.State state = thread.getState();
            calm = state == Thread.State.WAITING || state == Thread.State.TIMED_WAITING ? calm + 1 : 0;
            Thread.sleep(10);
        }
    }

    /**
     * 让中断工具的那个线程等一等，等工具线程交出结果、停下来了再往下走。
     * 中断一个登记过 Channel 的线程时，标准库会在发出中断的线程上调用 implCloseChannel，就在这里等。
     */
    private static final class GradeHandover extends AbstractInterruptibleChannel {
        private final Thread worker = Thread.currentThread();
        private volatile boolean interrupted;

        /** 把当前线程登记上。不调用配对的 end：它要等发出中断的线程走完，两边会互相等。 */
        GradeHandover() {
            begin();
        }

        @Override
        protected void implCloseChannel() {
            long deadline = System.nanoTime() + Duration.ofSeconds(1).toNanos();
            while (System.nanoTime() < deadline) {
                if (interrupted && worker.getState() != Thread.State.RUNNABLE) return;
                LockSupport.parkNanos(200_000);
            }
        }
    }

    /** 开始以后一直不返回的工具，直到放行或者被中断。 */
    private static final class GradeBlocker implements Tool {
        private final boolean handover;
        private final Set<Thread> workers = ConcurrentHashMap.newKeySet();
        private final AtomicInteger started = new AtomicInteger();
        private final AtomicInteger interrupted = new AtomicInteger();
        private final CountDownLatch released = new CountDownLatch(1);

        GradeBlocker() {
            this(false);
        }

        /** handover 为 true 时，中断它的线程要等它交出结果才往下走。 */
        GradeBlocker(boolean handover) {
            this.handover = handover;
        }

        @Override
        public String run(String args) throws InterruptedException {
            GradeHandover channel = handover ? new GradeHandover() : null;
            workers.add(Thread.currentThread());
            started.incrementAndGet();
            try {
                released.await();
            } catch (InterruptedException stopped) {
                interrupted.incrementAndGet();
                if (channel != null) channel.interrupted = true;
                throw stopped;
            }
            return "";
        }

        void release() {
            released.countDown();
        }

        void untilRunning(int count) throws Exception {
            untilRunning(count, "应当有 " + count + " 个工具同时在执行");
        }

        void untilRunning(int count, String note) throws Exception {
            Grade.eventually(
                    Duration.ofSeconds(2),
                    note,
                    count + " 个",
                    () -> started.get() + " 个",
                    text -> started.get() >= count);
        }

        void untilInterrupted(int count, String note) throws Exception {
            Grade.eventually(
                    Duration.ofSeconds(2),
                    note,
                    count + " 个工具收到中断",
                    () -> interrupted.get() + " 个",
                    text -> interrupted.get() >= count);
        }
    }

    /** 在自己的线程里调用 runAll。 */
    private static final class GradeCaller extends Thread {
        private final ToolRunner runner;
        private final List<ToolCall> calls;
        private volatile List<ToolResult> results;
        private volatile Throwable thrown;
        private volatile boolean flagLeft;

        GradeCaller(ToolRunner runner, List<ToolCall> calls) {
            super("run-1");
            this.runner = runner;
            this.calls = calls;
            setDaemon(true);
            start();
        }

        @Override
        public void run() {
            try {
                results = runner.runAll(calls);
            } catch (Throwable failure) {
                flagLeft = isInterrupted();
                thrown = failure;
            }
        }

        /** 等到全部调用都交出去了，线程停下来等结果；提前结束也算，由后面的检查说明原因。 */
        void untilWaiting() throws Exception {
            gradeUntilStopped(this);
        }

        List<ToolResult> result(String note) throws Exception {
            join(2000);
            Grade.check(!isAlive(), "工具都做完了，runAll 应当返回", "2 秒内返回", "还在等");
            if (note == null) {
                if (thrown instanceof Exception exception) throw exception;
                if (thrown instanceof Error error) throw error;
            } else if (thrown != null) {
                throw Grade.failure(note, "返回每个调用的结果", "抛出了 " + Grade.format(thrown));
            }
            return results;
        }
    }
}
