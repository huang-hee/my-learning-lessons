package com.mll.lesson;

import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import mll.lessonkit.Grade;
import mll.lessonkit.GradeFailure;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

class GradeTest {
    private static final int THREADS = 8;

    @Test
    @DisplayName("add 在多个线程里同时调用，次数和 token 数一笔都不丢")
    void addKeepsEveryCall() throws Exception {
        for (int round = 0; round < 5; round++) {
            UsageMeter meter = new UsageMeter();
            // 一半的调用挤在同一个会话上，另一半每次都是新会话
            gradeTogether("8 个线程同时调用 add", index -> {
                for (int i = 0; i < 5000; i++) {
                    meter.add("shared", 10, 3);
                    if (i % 10 == 0) meter.add("s" + index + "-" + i, 1, 1);
                }
            });
            Map<String, Usage> all = meter.snapshot();
            Grade.equal(
                    "8 个线程各对同一个会话调用 5000 次 add(…, 10, 3)，累计的用量不对",
                    new Usage(40_000, 400_000, 120_000),
                    all.get("shared"));
            Grade.equal("8 个线程还各记了 500 个不同的会话，会话的数量不对", 4001, all.size());
        }
    }

    @Test
    @DisplayName("snapshot 里的次数和 token 数对得上，拿到之后不再变化")
    void snapshotIsConsistent() throws Exception {
        UsageMeter meter = new UsageMeter();
        meter.add("s1", 10, 3);
        Map<String, Usage> before = meter.snapshot();
        Grade.check(before.containsKey("s1"), "对会话 s1 调用过 add，snapshot 里却没有它", "有 s1", before);
        Usage kept = before.get("s1");
        meter.add("s1", 10, 3);
        meter.add("s2", 10, 3);
        Grade.equal("拿到 snapshot 之后又调用了 add，已经拿到的结果跟着变了", Map.of("s1", kept), before);

        AtomicBoolean writing = new AtomicBoolean(true);
        FutureTask<Usage> reader = new FutureTask<>(() -> {
            while (writing.get()) {
                for (Usage usage : meter.snapshot().values()) {
                    boolean matches =
                            usage.inputTokens() == usage.calls() * 10
                                    && usage.outputTokens() == usage.calls() * 3;
                    if (!matches) return usage;
                }
            }
            return null;
        });
        Thread thread = new Thread(reader);
        thread.setDaemon(true);
        thread.start();
        try {
            gradeTogether("一边调用 add，一边反复调用 snapshot", index -> {
                for (int i = 0; i < 40_000; i++) meter.add(i % 2 == 0 ? "s1" : "s2", 10, 3);
            });
        } finally {
            writing.set(false);
        }
        Usage torn = Grade.doesNotThrow(
                "别的线程在调用 add 时，snapshot 抛出了异常", () -> reader.get(2, TimeUnit.SECONDS));
        Grade.check(
                torn == null,
                "每次都是 add(会话, 10, 3)，snapshot 却拿到了只更新了一半的用量",
                "inputTokens 是 calls 的 10 倍，outputTokens 是 3 倍",
                torn);
        gradeSnapshotWhileGrowing();
    }

    /** 会话很多，复制一份要花些时间；趁着复制，另一个线程一直加入新的会话。 */
    private static void gradeSnapshotWhileGrowing() throws Exception {
        UsageMeter meter = new UsageMeter();
        int seeded = 5_000;
        for (int i = 0; i < seeded; i++) meter.add("old-" + i, 10, 3);
        AtomicBoolean reading = new AtomicBoolean(true);
        CountDownLatch growing = new CountDownLatch(1);
        FutureTask<Void> writer = new FutureTask<>(() -> {
            for (int i = 0; i < 40_000 && reading.get(); i++) {
                meter.add("new-" + i, 10, 3);
                growing.countDown();
            }
            return null;
        });
        Thread thread = new Thread(writer);
        thread.setDaemon(true);
        thread.start();
        try {
            gradeAwait(growing, 1000);
            for (int i = 0; i < 100 && !writer.isDone(); i++) {
                Map<String, Usage> copy = Grade.doesNotThrow(
                        "另一个线程正在用 add 加入新的会话，snapshot 抛出了异常（读也要加锁）", meter::snapshot);
                Grade.check(
                        copy.size() > seeded,
                        "已经有 5001 个会话，另一个线程还在加入新的，snapshot 里的会话却少了",
                        "至少 5001 个",
                        copy.size() + " 个");
            }
        } finally {
            reading.set(false);
        }
        Grade.doesNotThrow(
                "一边调用 snapshot，一边用 add 加入新的会话，add 抛出了异常", () -> writer.get(2, TimeUnit.SECONDS));
    }

    @Test
    @DisplayName("startOrJoin 在同一个会话上同时调用，只启动一次运行，大家拿到同一个")
    void startsOnlyOnce() throws Exception {
        RunRegistry registry = new RunRegistry();
        AtomicInteger launched = new AtomicInteger();
        CountDownLatch second = new CountDownLatch(2);
        Run[] got = new Run[THREADS];
        CyclicBarrier arrived = new CyclicBarrier(THREADS);
        gradeTogether("8 个请求同时对会话 s1 调用 startOrJoin", index -> {
            arrived.await(2, TimeUnit.SECONDS); // 八个线程都跑起来了，再一起调用
            got[index] = registry.startOrJoin("s1", () -> {
                int number = launched.incrementAndGet();
                // 启动得慢一点，等着看有没有第二个请求也来启动
                second.countDown();
                gradeAwait(second, 400);
                return new Run("run-" + number);
            });
        });
        Grade.equal("8 个请求同时来，launcher 被调用的次数不对", 1, launched.get());
        for (Run run : got) Grade.equal("有的请求拿到了另一个运行", new Run("run-1"), run);
        Grade.equal(
                "s1 有运行在进行，另一个会话 s2 应当启动自己的",
                new Run("other"),
                registry.startOrJoin("s2", () -> new Run("other")));
    }

    @Test
    @DisplayName("finish 只清掉自己那次运行，迟到的 finish 不影响新的运行")
    void lateFinishIsIgnored() throws Exception {
        RunRegistry registry = new RunRegistry();
        Run old = registry.startOrJoin("s1", () -> new Run("old"));
        Grade.equal("运行结束后第一次调用 finish 的返回值不对", true, registry.finish("s1", old));
        Grade.equal("同一个运行再调用一次 finish，返回值不对", false, registry.finish("s1", old));
        registry.startOrJoin("s1", () -> new Run("new"));
        Grade.equal("会话已经换成新的运行，旧运行迟到的 finish 返回值不对", false, registry.finish("s1", old));
        Grade.equal(
                "旧运行迟到的 finish 之后，新的运行应当还在",
                new Run("new"),
                registry.startOrJoin("s1", () -> new Run("another")));

        // 同一个运行有 8 个线程同时来结束，只有一个算数；每 500 个对齐一次，让它们总是同时到
        int runs = 20_000;
        Run[] all = new Run[runs];
        for (int i = 0; i < runs; i++) {
            Run run = new Run("run-" + i);
            all[i] = registry.startOrJoin("session-" + i, () -> run);
        }
        AtomicInteger finished = new AtomicInteger();
        CyclicBarrier aligned = new CyclicBarrier(THREADS);
        gradeTogether("8 个线程同时对同一批运行调用 finish", index -> {
            for (int i = 0; i < runs; i++) {
                if (i % 500 == 0) aligned.await(2, TimeUnit.SECONDS);
                if (registry.finish("session-" + i, all[i])) finished.incrementAndGet();
            }
        });
        Grade.equal("20000 个运行，每个都有 8 个线程同时调用 finish，返回 true 的次数不对", runs, finished.get());
    }

    @Test
    @DisplayName("transfer 几个方向同时进行也不会卡死，总额度不变")
    void transfersInEveryDirection() throws Exception {
        List<String> ids = List.of("s1", "s2", "s3");
        QuotaBook book = new QuotaBook(Map.of("s1", 1000L, "s2", 1000L, "s3", 1000L));
        Crowd around = new Crowd();
        gradeTogether("8 个线程在三个会话之间来回调用 transfer", index -> {
            for (int i = 0; around.going(); i++) {
                String from = ids.get((index + i) % 3);
                String to = ids.get((index + i + 1 + index % 2) % 3);
                book.transfer(from, to, 1);
            }
        });
        long total = 0;
        for (String id : ids) total += book.balance(id);
        Grade.equal("三个会话的额度一开始共 3000，8 个线程来回转了一阵之后总额不对", 3000L, total);

        // Aa 和 BB 的 hashCode 相同，按 hashCode 排先后的写法，两个方向拿锁的顺序会相反
        QuotaBook twins = new QuotaBook(Map.of("Aa", 1000L, "BB", 1000L));
        Crowd between = new Crowd();
        gradeTogether("8 个线程在会话 Aa 和 BB（hashCode 相同）之间来回调用 transfer", index -> {
            while (between.going()) {
                if (index % 2 == 0) twins.transfer("Aa", "BB", 1);
                else twins.transfer("BB", "Aa", 1);
            }
        });
        Grade.equal(
                "Aa 和 BB 的额度一开始共 2000，来回转之后总额不对",
                2000L,
                twins.balance("Aa") + twins.balance("BB"));

        QuotaBook same = new QuotaBook(Map.of("s1", 10L));
        same.transfer("s1", "s1", 4);
        Grade.equal("s1 有 10，自己转给自己 4，额度应当不变", 10L, same.balance("s1"));
    }

    @Test
    @DisplayName("transfer 同时从一个会话扣也不会扣成负数，额度不够时返回 false")
    void neverOverdraws() throws Exception {
        QuotaBook small = new QuotaBook(Map.of("s1", 5L, "s2", 1L));
        Grade.equal("s1 只有 5，转 6 的返回值不对", false, small.transfer("s1", "s2", 6));
        Grade.equal("额度不够，s1 的额度不应当变", 5L, small.balance("s1"));
        Grade.equal("额度不够，s2 的额度不应当变", 1L, small.balance("s2"));
        Grade.equal("s1 有 5，正好转 5 的返回值不对", true, small.transfer("s1", "s2", 5));
        Grade.equal("转完之后 s2 的额度不对", 6L, small.balance("s2"));

        // 每个会话只有 2，八个线程都从第一个会话扣起，一次扣 1，扣不动了才换下一个：
        // 来晚的线程在扣空的会话上一下就过去，很快追上前面的，所以大家总挤在同一个会话上
        int accounts = 100_000;
        Map<String, Long> initial = new HashMap<>();
        for (int i = 0; i < accounts; i++) initial.put("a" + i, 2L);
        initial.put("sink", 0L);
        QuotaBook book = new QuotaBook(initial);
        AtomicInteger succeeded = new AtomicInteger();
        Crowd crowd = new Crowd();
        gradeTogether("8 个线程同时从同一批会话调用 transfer", index -> {
            for (int i = 0; i < accounts && crowd.going(); i++) {
                // 一个会话最多扣成 2 次，第 3 次还成功就已经多扣了，不用再试
                int taken = 0;
                while (taken < 3 && book.transfer("a" + i, "sink", 1)) taken++;
                succeeded.addAndGet(taken);
                if (taken == 3) continue;
                // 这些会话只出不进：返回 false 时额度已经不够，之后也不会再够
                long rest = book.balance("a" + i);
                Grade.check(rest < 1, "会话里还有额度，转 1 却返回了 false", "额度不够才返回 false", "还剩 " + rest);
            }
        });
        long left = 0;
        for (int i = 0; i < accounts; i++) {
            long balance = book.balance("a" + i);
            Grade.check(balance >= 0, "会话只有 2，8 个线程同时来转，每次转走 1，剩下的额度不对", "0 到 2 之间", balance);
            left += balance;
        }
        long received = book.balance("sink");
        Grade.equal("返回 true 多少次，收款会话就该收到多少。收款会话的额度不对", (long) succeeded.get(), received);
        Grade.equal("各个会话剩下的，加上收款会话收到的，应当等于一开始的总额度", 2L * accounts, left + received);
    }

    @Test
    @DisplayName("decide 同时调用只认第一次，每个在等的线程都拿到这个决定")
    void decisionReachesEveryWaiter() throws Exception {
        ApprovalGate gate = new ApprovalGate();
        List<GradeWaiter> waiters = new ArrayList<>();
        for (int i = 0; i < 3; i++) waiters.add(new GradeWaiter(gate, Duration.ofSeconds(4)));
        for (GradeWaiter waiter : waiters) waiter.untilWaiting();
        Grade.equal("第一次调用 decide 的返回值不对", true, gate.decide(Decision.APPROVED));
        Grade.equal("已经批准了，再调用 decide(REJECTED) 的返回值不对", false, gate.decide(Decision.REJECTED));
        for (GradeWaiter waiter : waiters) {
            Grade.equal("三个线程在等，决定是 APPROVED，其中一个等到的不对", Decision.APPROVED, waiter.result(2));
        }
        Grade.equal(
                "已经决定了，后来的 awaitDecision 应当直接拿到",
                Decision.APPROVED,
                Grade.within(Duration.ofSeconds(1), "已经决定了，awaitDecision 还在等", () ->
                        gate.awaitDecision(Duration.ofSeconds(3))));

        ApprovalGate[] gates = new ApprovalGate[20_000];
        for (int i = 0; i < gates.length; i++) gates[i] = new ApprovalGate();
        AtomicInteger accepted = new AtomicInteger();
        gradeTogether("8 个线程同时调用 decide", index -> {
            for (ApprovalGate each : gates) if (each.decide(Decision.APPROVED)) accepted.incrementAndGet();
        });
        Grade.equal("20000 次审批，每次都有 8 个线程同时来决定，返回 true 的次数不对", gates.length, accepted.get());
    }

    @Test
    @DisplayName("awaitDecision 到时间才返回 EXPIRED，中途被叫醒不会提前返回，也不会重新计时")
    void expiresOnTime() throws Exception {
        ApprovalGate gate = new ApprovalGate();
        long begin = System.nanoTime();
        GradeWaiter waiter = new GradeWaiter(gate, Duration.ofMillis(500));
        waiter.untilWaiting();
        long deadline = begin + Duration.ofSeconds(3).toNanos();
        while (waiter.isAlive() && System.nanoTime() < deadline) {
            Thread.sleep(40);
            // 别的代码也可能拿这个对象当锁，叫醒正在 wait 的线程
            synchronized (gate) {
                gate.notifyAll();
            }
        }
        Decision decision = waiter.result(0);
        long waited = (waiter.endedAt - begin) / 1_000_000;
        Grade.equal("没有人决定，awaitDecision(500 毫秒) 的结果不对", Decision.EXPIRED, decision);
        Grade.check(
                waited >= 495,
                "没有人决定，awaitDecision(500 毫秒) 提前返回了",
                "等满 500 毫秒",
                "等了 " + waited + " 毫秒");

        // 剩下的时间不到 1 毫秒，又没有人来叫醒：换算成毫秒是 0，而 wait(0) 是一直等
        GradeWaiter brief = new GradeWaiter(new ApprovalGate(), Duration.ofNanos(500_000));
        brief.join(1000);
        Grade.check(
                !brief.isAlive(),
                "没有人决定，也没有人叫醒，awaitDecision(0.5 毫秒) 过了 1 秒还在等（wait(0) 是一直等）",
                "返回 EXPIRED",
                "线程的状态是 " + brief.getState() + gradeWhere(brief));
        Grade.equal("没有人决定，awaitDecision(0.5 毫秒) 的结果不对", Decision.EXPIRED, brief.result(0));
    }

    @Test
    @DisplayName("awaitDecision 等待中被中断，抛出 InterruptedException")
    void interruptStopsWaiting() throws Exception {
        GradeWaiter waiter = new GradeWaiter(new ApprovalGate(), Duration.ofSeconds(4));
        waiter.untilWaiting();
        waiter.interrupt();
        String note = "线程正在 awaitDecision 里等，对它调用了 interrupt()";
        waiter.join(2000);
        Grade.check(!waiter.isAlive(), note, "2 秒内停下，抛出 InterruptedException", "还在等");
        Grade.throwsException(InterruptedException.class, note, () -> waiter.result(0));
    }

    private interface GradeStep {
        void run(int index) throws Exception;
    }

    /**
     * 几个线程抢同一份数据的那几段跑多久：从第一个线程开始跑算起 300 毫秒。
     * 按时间，不按次数：几万次调用一两毫秒就做完，核少或者电脑正忙时，后面的线程还没轮到，
     * 前面的已经跑完了，谁也没撞上谁，没加锁的写法也能过。
     */
    private static final class Crowd {
        private final AtomicLong until = new AtomicLong();

        boolean going() {
            until.compareAndSet(0, System.nanoTime() + Duration.ofMillis(300).toNanos());
            return System.nanoTime() < until.get();
        }
    }

    /** 八个线程一起开始，全部结束才返回；4 秒内没有结束就说明停在哪里。 */
    private static void gradeTogether(String what, GradeStep step) throws Exception {
        CountDownLatch start = new CountDownLatch(1);
        List<FutureTask<Void>> tasks = new ArrayList<>();
        for (int i = 0; i < THREADS; i++) {
            int index = i;
            Callable<Void> body = () -> {
                start.await();
                step.run(index);
                return null;
            };
            FutureTask<Void> task = new FutureTask<>(body);
            Thread thread = new Thread(task, "request-" + index);
            thread.setDaemon(true);
            thread.start();
            tasks.add(task);
        }
        start.countDown();
        Grade.within(Duration.ofSeconds(4), what + "，一直没有结束", () -> {
            for (FutureTask<Void> task : tasks) {
                try {
                    task.get();
                } catch (ExecutionException failed) {
                    if (failed.getCause() instanceof GradeFailure failure) throw failure;
                    throw Grade.failure(what + "，抛出了异常", "不抛出异常", Grade.format(failed.getCause()));
                }
            }
        });
    }

    private static void gradeAwait(CountDownLatch latch, long ms) {
        try {
            latch.await(ms, TimeUnit.MILLISECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    /** 线程停在练习代码的哪一行，说明里用。 */
    private static String gradeWhere(Thread thread) {
        for (StackTraceElement frame : thread.getStackTrace()) {
            String name = frame.getClassName();
            if (name.startsWith("com.mll.lesson.") && !name.startsWith("com.mll.lesson.Grade")) {
                return "，停在 " + frame.getFileName() + " 第 " + frame.getLineNumber() + " 行";
            }
        }
        return "";
    }

    /** 一个调用 awaitDecision 的线程，记下它的结果和结束时间。 */
    private static final class GradeWaiter extends Thread {
        private final ApprovalGate gate;
        private final Duration timeout;
        private volatile Decision decision;
        private volatile Throwable thrown;
        private volatile long endedAt;

        GradeWaiter(ApprovalGate gate, Duration timeout) {
            super("tool-waiting");
            this.gate = gate;
            this.timeout = timeout;
            setDaemon(true);
            start();
        }

        @Override
        public void run() {
            try {
                decision = gate.awaitDecision(timeout);
            } catch (Throwable failure) {
                thrown = failure;
            } finally {
                endedAt = System.nanoTime();
            }
        }

        /** 等到线程真的停在 awaitDecision 里。 */
        void untilWaiting() throws Exception {
            Grade.eventually(
                    Duration.ofSeconds(2),
                    "还没有人决定，调用 awaitDecision 的线程应当停下来等，不占用 CPU",
                    "线程的状态是 WAITING 或 TIMED_WAITING",
                    () -> isAlive() ? getState().toString() : "已经返回了 " + (thrown == null ? decision : thrown),
                    state -> state.endsWith("WAITING"));
        }

        Decision result(int seconds) throws Exception {
            join(Math.max(1, seconds * 1000L));
            if (isAlive()) {
                throw Grade.failure("awaitDecision 应当返回了，却还在等", "返回一个决定", "线程的状态是 " + getState() + gradeWhere(this));
            }
            if (thrown instanceof Exception exception) throw exception;
            if (thrown instanceof Error error) throw error;
            return decision;
        }
    }
}
