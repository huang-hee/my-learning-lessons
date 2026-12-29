package com.mll.lesson;

import java.net.ConnectException;
import java.nio.channels.AsynchronousCloseException;
import java.nio.channels.spi.AbstractInterruptibleChannel;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Callable;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.concurrent.locks.LockSupport;
import mll.lessonkit.Grade;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

class GradeTest {
    /** 除了专门测超时的，都不应当等到这么久。 */
    private static final Duration LONG = Duration.ofSeconds(4);

    @Test
    @DisplayName("每个工具调用都在自己的虚拟线程里执行，线程用完不复用")
    void ownVirtualThread() throws Exception {
        List<Thread> threads = Collections.synchronizedList(new ArrayList<>());
        Tool tool =
                new Tool("whoami", "crm", input -> {
                    threads.add(Thread.currentThread());
                    Thread.sleep(5);
                    return input;
                });
        ToolGateway gateway = new ToolGateway(List.of(tool), Map.of("crm", 3), LONG);
        List<ToolCall> calls = Grader.calls("whoami", 40);
        // 分三次调用：线程要是放进池子里，后两次就会用到前一次的
        for (int i = 0; i < 3; i++) Grader.allOk("调用 40 次同一个工具", gateway.runAll(calls), calls);
        Grade.equal("三次 runAll，每次 40 个调用，每个都应当真的执行工具，执行的次数不对", 120, threads.size());

        long platform = threads.stream().filter(thread -> !thread.isVirtual()).count();
        Grade.check(
                platform == 0,
                "三次 runAll 一共 120 个调用，有的在平台线程里执行",
                "120 次都在虚拟线程里",
                platform + " 次在平台线程里，例如 " + threads.stream().filter(t -> !t.isVirtual()).findFirst().orElse(null));
        long distinct = threads.stream().map(Thread::threadId).distinct().count();
        Grade.equal("虚拟线程被重复使用了，三次 runAll 一共 120 个调用，用到的线程个数不对", 120L, distinct);
    }

    @Test
    @DisplayName("runAll 同时执行全部调用，结果按传入的顺序返回，抛出异常的只把自己记成 FAILED，写明原因")
    void concurrentAndOrdered() throws Exception {
        Grader.Gauge gauge = new Grader.Gauge();
        CountDownLatch together = new CountDownLatch(12);
        CountDownLatch[] done = new CountDownLatch[13];
        for (int i = 0; i < done.length; i++) done[i] = new CountDownLatch(1);
        done[12].countDown();
        Tool tool =
                new Tool("echo", "crm", input -> {
                    gauge.enter();
                    try {
                        int index = Integer.parseInt(input);
                        together.countDown();
                        // 12 个都开始了才往下走，再按相反的顺序做完
                        together.await(1500, TimeUnit.MILLISECONDS);
                        if (together.getCount() == 0) done[index + 1].await(1, TimeUnit.SECONDS);
                        done[index].countDown();
                        if (index == 5) throw new IllegalStateException("CRM 返回 500");
                        return "结果 " + index;
                    } finally {
                        gauge.leave();
                    }
                });
        ToolGateway gateway = new ToolGateway(List.of(tool), Map.of("crm", 50), Duration.ofSeconds(4));
        List<ToolCall> calls = new ArrayList<>();
        for (int i = 0; i < 12; i++) calls.add(new ToolCall("echo", "" + i));
        Grader.Background<List<ToolResult>> run = new Grader.Background<>(() -> gateway.runAll(calls));
        if (!run.thread.join(Duration.ofMillis(4500))) {
            throw Grade.failure(
                    "12 个调用一起执行时很快就能做完，runAll 却没有返回（最多同时执行了 " + gauge.max() + " 个）",
                    "很快返回",
                    "4.5 秒后还没有返回");
        }
        List<ToolResult> results = run.join(LONG);
        Grade.equal("12 个调用、上游的上限是 50，应当全部同时执行，最多同时执行的个数不对", 12, gauge.max());

        List<String> expected = new ArrayList<>();
        for (int i = 0; i < 12; i++) expected.add(i == 5 ? "FAILED CRM 返回 500" : "OK 结果 " + i);
        List<String> actual = new ArrayList<>();
        for (ToolResult result : results) {
            // 原因前面带上异常的类名，也算写明了
            boolean failed = result.status() == ToolResult.Status.FAILED;
            boolean told = failed && result.text() != null && result.text().contains("CRM 返回 500");
            actual.add(result.status() + " " + (told ? "CRM 返回 500" : result.text()));
        }
        Grade.equal("第 6 个调用抛出了异常，其余成功，后面的比前面的先做完。结果或顺序不对", expected, actual);

        List<ToolResult> unknown =
                gateway.runAll(List.of(new ToolCall("no_such_tool", "x")));
        Grade.equal("调用一个不存在的工具，状态不对", ToolResult.Status.FAILED, unknown.get(0).status());

        // 连不上上游时 HttpClient 抛出的就是没有消息的 ConnectException。两次的工具名和参数都一样，
        // text 里能不同的只有原因
        List<String> reasons = new ArrayList<>();
        for (Exception silent : List.of(new ConnectException(), new IllegalStateException())) {
            String type = silent.getClass().getSimpleName();
            Tool down =
                    new Tool("down", "crm", in -> {
                        throw silent;
                    });
            ToolResult refused =
                    new ToolGateway(List.of(down), Map.of("crm", 5), LONG).runAll(Grader.calls("down", 1)).get(0);
            Grade.equal("工具抛出了 " + type + "，状态不对", ToolResult.Status.FAILED, refused.status());
            String reason = refused.text();
            Grade.check(
                    reason != null && !reason.isBlank() && !reason.equals("null"),
                    "工具抛出的 " + type + " 没有消息，getMessage() 是 null。结果的 text 里没有写明原因",
                    "text 不为空，读得出是什么错，例如异常的类名",
                    "text 是 " + Grade.format(reason));
            reasons.add(reason);
        }
        Grade.check(
                !reasons.get(0).equals(reasons.get(1)),
                "同一个工具，一次抛出 ConnectException，一次抛出 IllegalStateException，都没有消息。"
                        + "两次的 text 一样，看不出是什么错",
                "两次的 text 不一样，各自读得出是什么错，例如异常的类名",
                "两次都是 " + Grade.format(reasons.get(0)));
    }

    @Test
    @DisplayName("同一个上游同时执行的调用不超过上限，几次 runAll 同时进行时也一样")
    void limitPerUpstream() throws Exception {
        Grader.Gauge gauge = new Grader.Gauge();
        CountDownLatch three = new CountDownLatch(3);
        Callable<String> work =
                () -> {
                    gauge.enter();
                    try {
                        three.countDown();
                        three.await(1, TimeUnit.SECONDS);
                        Thread.sleep(15);
                        return "ok";
                    } finally {
                        gauge.leave();
                    }
                };
        // search 和 read 背后是同一个上游。mail 的工具不调用：把几个上游的上限加起来共用一份时，
        // notes 就能用到 mail 的那 3 个
        List<Tool> tools =
                List.of(
                        new Tool("search", "notes", in -> work.call()),
                        new Tool("read", "notes", in -> work.call()),
                        new Tool("send", "mail", in -> "ok"));
        ToolGateway gateway = new ToolGateway(tools, Map.of("notes", 3, "mail", 3), LONG);
        List<ToolCall> calls = new ArrayList<>();
        for (int i = 0; i < 6; i++) calls.add(new ToolCall(i % 2 == 0 ? "search" : "read", "" + i));

        List<Grader.Background<List<ToolResult>>> runs = new ArrayList<>();
        for (int i = 0; i < 4; i++) runs.add(new Grader.Background<>(() -> gateway.runAll(calls)));
        for (Grader.Background<List<ToolResult>> run : runs) {
            Grader.allOk("四次 runAll 同时进行，每次 6 个调用", run.join(LONG), calls);
        }
        Grade.equal(
                "四次 runAll 同时进行，只调用了上游 notes 的工具，mail 一个也没调用，两个上游的上限都是 3。"
                        + "notes 最多同时执行的个数不对",
                3,
                gauge.max());
    }

    @Test
    @DisplayName("一个上游排满时，别的上游的调用照常执行")
    void upstreamsAreIndependent() throws Exception {
        // 两边都等对方开始。谁先拿到名额不一定，只让 export 等 mail 的话，mail 碰巧最先时，
        // 几个上游共用一份名额也看不出来
        CountDownLatch exportStarted = new CountDownLatch(1);
        CountDownLatch mailStarted = new CountDownLatch(1);
        AtomicBoolean mailMissing = new AtomicBoolean();
        AtomicBoolean exportMissing = new AtomicBoolean();
        Tool slow =
                new Tool("export", "report", in -> {
                    exportStarted.countDown();
                    if (!mailMissing.get() && !mailStarted.await(1500, TimeUnit.MILLISECONDS)) mailMissing.set(true);
                    return "ok";
                });
        Tool quick =
                new Tool("mail", "mail", in -> {
                    mailStarted.countDown();
                    if (!exportStarted.await(1500, TimeUnit.MILLISECONDS)) exportMissing.set(true);
                    return "ok";
                });
        ToolGateway gateway =
                new ToolGateway(List.of(slow, quick), Map.of("report", 1, "mail", 1), LONG);
        List<ToolCall> calls = new ArrayList<>(Grader.calls("export", 4));
        calls.add(new ToolCall("mail", "x"));
        List<ToolResult> results = gateway.runAll(calls);
        Grade.check(
                !mailMissing.get(),
                "上游 report 的唯一名额被占着，另有 3 个调用在排队，这时上游 mail 是空的，它的调用却一直没有开始",
                "mail 的调用立刻执行",
                "等了 1.5 秒还没有开始");
        Grade.check(
                !exportMissing.get(),
                "上游 mail 的唯一名额被占着，这时上游 report 是空的，它的 4 个调用却一个都没有开始",
                "report 的第一个调用立刻执行",
                "等了 1.5 秒还没有开始");
        Grader.allOk("report 4 个调用、mail 1 个调用", results, calls);
    }

    @Test
    @DisplayName("到了限时，没做完的调用记成 TIMED_OUT 并被中断，工具响应中断后 runAll 随即返回")
    void timeoutInterrupts() throws Exception {
        CountDownLatch interrupted = new CountDownLatch(2);
        Tool stuck = new Tool("stuck", "crm", in -> Grader.sleepUntilInterrupted(3500, interrupted));
        Tool quick = new Tool("quick", "crm", in -> "ok");
        ToolGateway gateway =
                new ToolGateway(List.of(stuck, quick), Map.of("crm", 9), Duration.ofMillis(400));
        long begin = System.nanoTime();
        List<ToolResult> results =
                gateway.runAll(
                        List.of(new ToolCall("stuck", "a"), new ToolCall("quick", "b"), new ToolCall("stuck", "c")));
        long millis = (System.nanoTime() - begin) / 1_000_000;
        Grade.equal(
                "限时 400 毫秒，第 1、3 个工具要 3.5 秒，第 2 个马上完成。三个调用的状态不对",
                List.of(ToolResult.Status.TIMED_OUT, ToolResult.Status.OK, ToolResult.Status.TIMED_OUT),
                results.stream().map(ToolResult::status).toList());
        Grade.check(
                interrupted.await(1, TimeUnit.SECONDS),
                "到了限时，两个还在执行的工具应当被中断",
                "2 个都收到中断",
                (2 - interrupted.getCount()) + " 个收到中断，其余还在执行");
        Grade.check(
                millis < 2400,
                "限时 400 毫秒，runAll 却等了很久才返回",
                "400 毫秒左右返回",
                millis + " 毫秒后才返回");

        // 每个都在前一个结束之后不到 800 毫秒时做完：每次重新计时就一直等不到超时
        Tool timed =
                new Tool("timed", "crm", in -> {
                    Thread.sleep(Long.parseLong(in));
                    return "ok";
                });
        ToolGateway shared = new ToolGateway(List.of(timed), Map.of("crm", 9), Duration.ofMillis(800));
        begin = System.nanoTime();
        results =
                shared.runAll(
                        List.of(
                                new ToolCall("timed", "400"),
                                new ToolCall("timed", "1150"),
                                new ToolCall("timed", "1900")));
        millis = (System.nanoTime() - begin) / 1_000_000;
        Grade.equal(
                "限时 800 毫秒，三个工具各要 400、1150、1900 毫秒。限时是整次 runAll 的，不是每个调用各有 800 毫秒。"
                        + "runAll 用了 " + millis + " 毫秒，三个调用的状态不对",
                List.of(ToolResult.Status.OK, ToolResult.Status.TIMED_OUT, ToolResult.Status.TIMED_OUT),
                results.stream().map(ToolResult::status).toList());
        Grade.check(millis < 1700, "限时 800 毫秒，runAll 等得太久", "800 毫秒左右返回", millis + " 毫秒后才返回");
    }

    @Test
    @DisplayName("排队等名额的时间也算在限时里，到点还没轮到的不再开始，名额也不多不少")
    void queueingCountsTowardsTimeout() throws Exception {
        Grader.Gauge gauge = new Grader.Gauge();
        // 被中断也先不放手，什么时候归还名额由判题决定：一被中断就归还的话，排队的有时来得及一个个拿到再还，
        // 没拿到也归还的写法就露不出来
        Grader.KeptTool kept = new Grader.KeptTool(gauge);
        Tool quick =
                new Tool("quick", "crm", in -> {
                    gauge.enter();
                    try {
                        Thread.sleep(20);
                        return "ok";
                    } finally {
                        gauge.leave();
                    }
                });
        ToolGateway gateway =
                new ToolGateway(List.of(kept.tool, quick), Map.of("crm", 1), Duration.ofMillis(400));
        Grader.Background<List<ToolResult>> first =
                new Grader.Background<>(() -> gateway.runAll(Grader.calls("kept", 4)));
        try {
            kept.interrupted.await(1500, TimeUnit.MILLISECONDS);
            Grade.equal("上限是 1，第一个调用一直占着名额，另外 3 个应当排队，真正执行过的个数不对", 1, kept.started.get());
            // 名额还占着，后来的一直排到限时。第一次返回时，它自己排队的那个也已经停掉
            for (int i = 0; i < 2; i++) gateway.runAll(Grader.calls("quick", 1));
            Grade.equal(
                    "上限是 1，第一个调用占着名额还没有做完，另外 3 个排队的到了限时已经停掉。"
                            + "这时再调用工具，应当接着排队，最多同时执行的个数不对",
                    1,
                    gauge.max());
        } finally {
            kept.release.countDown();
        }
        Grade.equal(
                "上限是 1，第一个调用一直占着名额，另外 3 个在排队。到了限时，4 个调用的状态不对",
                Collections.nCopies(4, ToolResult.Status.TIMED_OUT),
                first.join(LONG).stream().map(ToolResult::status).toList());
        Thread.sleep(100);
        Grade.equal("到了限时，排队的 3 个调用不应当再开始，真正执行过的个数不对", 1, kept.started.get());

        // 做完一个就说明名额还回来了。机器慢时 3 个不一定都赶得上限时
        List<ToolResult> after = gateway.runAll(Grader.calls("quick", 3));
        Grade.check(
                after.stream().anyMatch(result -> result.status() == ToolResult.Status.OK),
                "上一批超时、占着名额的工具也已经停下，再调用 3 个 20 毫秒的工具，到了 400 毫秒的限时一个也没有做完",
                "名额已经还回来，工具能执行",
                after);
        Grade.equal("上一批超时之后，上限仍然应当是 1，最多同时执行的个数不对", 1, gauge.max());

        // 停止是一个一个来的。停到第一个正在执行的调用时先卡住，让其余正在执行的做完、归还名额，
        // 这时还没轮到停止的排队者会拿到名额。停止的先后和线程编号有关，偶尔排队的正好都先停下了，
        // 换一批编号再来一次就不会
        for (int i = 0; i < 2; i++) {
            Grader.HeldTool held = new Grader.HeldTool();
            Grader.KeptTool again = new Grader.KeptTool(new Grader.Gauge());
            ToolGateway busy =
                    new ToolGateway(List.of(held.tool, again.tool), Map.of("crm", 5), Duration.ofMillis(200));
            busy.runAll(Grader.calls("held", 60));
            Thread.sleep(50);
            Grade.equal(
                    "上限是 5，到了限时有 5 个在执行、55 个在排队。停止它们的过程中有名额还回来，排队的不应当再拿去用，"
                            + "真正执行过的个数不对",
                    5,
                    held.started.get());

            // 停止之后才等到的名额，也要正好还一次。占到名额的一直不放手，所以不用赶在同一时刻：
            // 一批到了限时还没占满，就再来一批接着占
            try {
                long deadline = System.nanoTime() + 1_500_000_000;
                boolean full = false;
                while (!full && System.nanoTime() < deadline) {
                    new Grader.Background<>(() -> busy.runAll(Grader.calls("kept", 10)));
                    full = again.arrived.tryAcquire(5, 250, TimeUnit.MILLISECONDS);
                }
                Grade.check(
                        full,
                        "上限是 5，上一批到了限时，已经全部停下。再调用同一个上游，等了 1.5 秒也占不满 5 个名额："
                                + "停止的过程中有的调用等到了名额，没有归还",
                        "5 个同时执行",
                        again.started.get() + " 个同时执行，其余的一直等不到名额");
                Grade.check(
                        !again.arrived.tryAcquire(100, TimeUnit.MILLISECONDS),
                        "上限是 5，上一批到了限时，已经全部停下。再调用同一个上游，5 个还在执行，又有别的开始了："
                                + "停止的过程中有的名额还了不止一次",
                        "最多 5 个同时执行",
                        "至少 6 个同时执行");
            } finally {
                again.release.countDown();
            }
        }
    }

    @Test
    @DisplayName("runAll 被中断时，正在执行的工具也被中断，并抛出 InterruptedException")
    void interruptCancelsAll() throws Exception {
        CountDownLatch started = new CountDownLatch(3);
        CountDownLatch interrupted = new CountDownLatch(3);
        Tool stuck =
                new Tool("stuck", "crm", in -> {
                    started.countDown();
                    return Grader.sleepUntilInterrupted(3500, interrupted);
                });
        ToolGateway gateway = new ToolGateway(List.of(stuck), Map.of("crm", 9), Duration.ofSeconds(30));
        Grader.Background<List<ToolResult>> run =
                new Grader.Background<>(() -> gateway.runAll(Grader.calls("stuck", 3)));
        Grade.check(
                started.await(1, TimeUnit.SECONDS),
                "三个工具应当同时开始执行",
                "3 个都开始",
                (3 - started.getCount()) + " 个开始了");
        run.thread.interrupt();
        Grade.check(
                interrupted.await(1, TimeUnit.SECONDS),
                "执行 runAll 的线程被中断，三个正在执行的工具也应当被中断",
                "3 个都收到中断",
                (3 - interrupted.getCount()) + " 个收到中断，其余还在执行");
        Grade.throwsException(
                InterruptedException.class,
                "执行 runAll 的线程被中断，runAll 应当把 InterruptedException 抛给调用方",
                () -> run.join(Duration.ofSeconds(1)));
        Grade.check(
                !run.stillInterrupted,
                "runAll 抛出了 InterruptedException，又恢复了中断标志。两种只选一种：调用方处理完这个异常再去等别的，"
                        + "会被同一次中断再打断一次",
                "只抛出异常",
                "抛出异常，中断标志也是 true");
    }

    @Test
    @DisplayName("很多线程同时来取令牌时只换一次，过期后再换，换失败时下次重新换")
    void tokenIsFetchedOnce() throws Exception {
        Grader.FakeClock clock = new Grader.FakeClock();
        AtomicInteger fetched = new AtomicInteger();
        AtomicBoolean broken = new AtomicBoolean(true);
        TokenCache cache =
                new TokenCache(
                        () -> {
                            int number = fetched.incrementAndGet();
                            Thread.sleep(30);
                            if (broken.get()) throw new IllegalStateException("授权服务器没有响应");
                            return new Token("t" + number, clock.instant().plusSeconds(60));
                        },
                        clock);
        Grade.throwsException(IllegalStateException.class, "换令牌失败，应当把异常抛给调用方", cache::get);
        broken.set(false);

        Set<String> values = ConcurrentHashMap.newKeySet();
        List<Grader.Background<String>> callers = new ArrayList<>();
        CountDownLatch go = new CountDownLatch(1);
        for (int i = 0; i < 20; i++) {
            callers.add(new Grader.Background<>(() -> {
                go.await();
                return cache.get();
            }));
        }
        go.countDown();
        for (Grader.Background<String> caller : callers) {
            if (!caller.thread.join(Duration.ofSeconds(1))) {
                throw Grade.failure(
                        "上一次换令牌失败，抛出了异常。之后再来取的线程一直停在 TokenCache.get 里，看看失败时锁有没有释放",
                        "换到新令牌",
                        "1 秒后还没有返回");
            }
            values.add(String.valueOf(caller.join(LONG)));
        }
        Grade.equal("上次换令牌失败了，这次 20 个线程同时来取，应当只换一次，拿到同一个", Set.of("t2"), values);
        clock.now = clock.now.plusSeconds(59);
        Grade.equal("令牌 60 秒后过期，过了 59 秒再取，应当还是原来那个", "t2", cache.get());
        clock.now = clock.now.plusSeconds(1);
        Grade.equal("令牌刚好到期，应当换一个新的", "t3", cache.get());
    }

    @Test
    @DisplayName("令牌换得很慢时，等它的虚拟线程不占住载体线程，被中断就马上停下")
    void waitingDoesNotPin() throws Exception {
        CountDownLatch fetching = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        AtomicReference<Thread> fetcher = new AtomicReference<>();
        TokenCache cache =
                new TokenCache(
                        () -> {
                            fetcher.set(Thread.currentThread());
                            fetching.countDown();
                            release.await();
                            return new Token("t1", Instant.MAX);
                        },
                        Clock.systemUTC());
        // 比载体线程多，只要等待时占住载体线程，就会一个都不剩
        int waiting = Runtime.getRuntime().availableProcessors() + 8;
        List<String> values = Collections.synchronizedList(new ArrayList<>());
        List<Thread> threads = new ArrayList<>();
        try {
            for (int i = 0; i < waiting; i++) {
                threads.add(Thread.startVirtualThread(() -> {
                    try {
                        values.add(cache.get());
                    } catch (Exception e) {
                        values.add(e.toString());
                    }
                }));
            }
            Grade.check(
                    fetching.await(1, TimeUnit.SECONDS), "调用 get 之后应当去换令牌", "调用了 fetch", "1 秒内没有调用");
            CountDownLatch ran = new CountDownLatch(1);
            Thread.startVirtualThread(ran::countDown);
            Grade.check(
                    ran.await(2, TimeUnit.SECONDS),
                    waiting + " 个虚拟线程在等同一个令牌，这时启动的另一个虚拟线程和令牌无关，却一直没有开始："
                            + "等待的线程没有让出载体线程",
                    "马上开始",
                    "2 秒后还没有开始");

            // 不是正在换令牌的那个，是等着的
            Thread waiter = threads.stream().filter(thread -> thread != fetcher.get()).findFirst().orElseThrow();
            waiter.interrupt();
            Grade.check(
                    waiter.join(Duration.ofSeconds(1)),
                    "一个虚拟线程在等别人换令牌，这时中断它，它应当马上停下，不等令牌换好",
                    "马上从 get 里抛出 InterruptedException",
                    "1 秒后还在等");
        } finally {
            release.countDown();
        }
        long deadline = System.nanoTime() + 1_000_000_000;
        for (Thread thread : threads) {
            if (!thread.join(Duration.ofNanos(Math.max(1, deadline - System.nanoTime())))) break;
        }
        List<String> tokens = values.stream().filter(value -> !value.contains("InterruptedException")).toList();
        Grade.equal(waiting + " 个虚拟线程同时来取，中断了一个，其余的在令牌换好之后 1 秒内拿到的不对", Collections.nCopies(waiting - 1, "t1"), tokens);
    }

    /** 判题自己用的小工具。 */
    private static final class Grader {
        static List<ToolCall> calls(String tool, int count) {
            List<ToolCall> calls = new ArrayList<>();
            for (int i = 0; i < count; i++) calls.add(new ToolCall(tool, "" + i));
            return calls;
        }

        static void allOk(String what, List<ToolResult> results, List<ToolCall> calls) {
            Grade.check(results != null, what + "，runAll 没有返回结果", calls.size() + " 个结果", "null");
            Grade.equal(what + "，结果的个数不对", calls.size(), results.size());
            for (ToolResult result : results) {
                Grade.check(result.status() == ToolResult.Status.OK, what + "，应当全部成功", "OK", result);
            }
        }

        static String sleepUntilInterrupted(long millis, CountDownLatch interrupted) throws InterruptedException {
            try {
                Thread.sleep(millis);
                return "做完了";
            } catch (InterruptedException e) {
                interrupted.countDown();
                throw e;
            }
        }

        /** 记录最多有几个同时在里面。 */
        static final class Gauge {
            private int now;
            private int max;

            synchronized void enter() {
                max = Math.max(max, ++now);
            }

            synchronized void leave() {
                now--;
            }

            synchronized int max() {
                return max;
            }
        }

        /** 等到放行为止，等的时候被中断也接着等。 */
        static void awaitQuietly(CountDownLatch latch) {
            while (true) {
                try {
                    latch.await();
                    return;
                } catch (InterruptedException e) {
                    // 判题要自己决定什么时候放行
                }
            }
        }

        /** 占住名额，被中断也先不停下，等到 release 才抛出 InterruptedException。 */
        static final class KeptTool {
            final AtomicInteger started = new AtomicInteger();
            /** 每开始一个就多一个，用来等到有几个在执行。 */
            final Semaphore arrived = new Semaphore(0);
            final CountDownLatch interrupted = new CountDownLatch(1);
            final CountDownLatch release = new CountDownLatch(1);
            final Tool tool = new Tool("kept", "crm", in -> keep());
            private final Gauge gauge;

            KeptTool(Gauge gauge) {
                this.gauge = gauge;
            }

            private String keep() throws InterruptedException {
                started.incrementAndGet();
                gauge.enter();
                arrived.release();
                try {
                    try {
                        release.await();
                        return "做完了";
                    } catch (InterruptedException e) {
                        interrupted.countDown();
                        Grader.awaitQuietly(release);
                        throw e;
                    }
                } finally {
                    gauge.leave();
                }
            }
        }

        /** 每次执行都停在 hold 里。第一次有人来中断时，中断的一方被拖住 300 毫秒，其余正在执行的趁这时做完。 */
        static final class HeldTool {
            final AtomicInteger started = new AtomicInteger();
            final Tool tool = new Tool("held", "crm", in -> hold());
            private final AtomicBoolean finish = new AtomicBoolean();
            private final AtomicBoolean first = new AtomicBoolean(true);
            private final Set<Hold> holds = ConcurrentHashMap.newKeySet();

            private String hold() {
                started.incrementAndGet();
                Hold hold = new Hold();
                holds.add(hold);
                hold.await();
                return "做完了";
            }

            /** 借用 NIO 通道的规则：中断停在 begin 和 end 之间的线程，要由中断的一方先把通道关好。 */
            private final class Hold extends AbstractInterruptibleChannel {
                // 一个一把：共用一把时闩锁一个接一个地叫醒，队头正被中断，后面的都醒不过来
                private final CountDownLatch done = new CountDownLatch(1);

                void await() {
                    begin();
                    try {
                        // 一直没有人来中断时，2 秒后全部放行
                        if (!finish.get() && !done.await(2, TimeUnit.SECONDS)) finishOthers();
                    } catch (InterruptedException e) {
                        Thread.currentThread().interrupt();
                    }
                    try {
                        end(true);
                    } catch (AsynchronousCloseException e) {
                        // 被中断了，和做完一样往下走
                    }
                }

                @Override
                protected void implCloseChannel() {
                    if (!first.compareAndSet(true, false)) return;
                    pause(100);
                    finishOthers();
                    pause(200);
                }

                // 自己正在被中断，这时醒来会停在中断锁上，还占着载体线程。只有一个处理器时，别的调用就都走不动了
                private void finishOthers() {
                    finish.set(true);
                    for (Hold hold : holds) if (hold != this) hold.done.countDown();
                }

                private void pause(long millis) {
                    LockSupport.parkNanos(millis * 1_000_000);
                }
            }
        }

        /** 在后台平台线程里执行，join 时取结果或原来的异常。 */
        static final class Background<T> {
            final Thread thread;
            volatile boolean stillInterrupted;
            private T value;
            private Exception failure;

            Background(Callable<T> call) {
                thread = Thread.ofPlatform().daemon().start(() -> {
                    try {
                        value = call.call();
                    } catch (Exception e) {
                        failure = e;
                        stillInterrupted = Thread.currentThread().isInterrupted();
                    }
                });
            }

            T join(Duration limit) throws Exception {
                if (!thread.join(limit)) {
                    throw Grade.failure("调用一直没有返回", limit.toMillis() + " 毫秒内返回", "还在等");
                }
                if (failure != null) throw failure;
                return value;
            }
        }

        static final class FakeClock extends Clock {
            volatile Instant now = Instant.parse("2030-01-01T00:00:00Z");

            @Override
            public Instant instant() {
                return now;
            }

            @Override
            public ZoneId getZone() {
                return ZoneOffset.UTC;
            }

            @Override
            public Clock withZone(ZoneId zone) {
                return this;
            }
        }
    }
}
