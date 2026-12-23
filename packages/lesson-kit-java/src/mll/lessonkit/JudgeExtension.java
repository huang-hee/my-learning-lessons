package mll.lessonkit;

import java.io.IOException;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.time.Duration;
import java.util.HashSet;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import org.junit.jupiter.api.extension.AfterAllCallback;
import org.junit.jupiter.api.extension.BeforeAllCallback;
import org.junit.jupiter.api.extension.ConditionEvaluationResult;
import org.junit.jupiter.api.extension.DynamicTestInvocationContext;
import org.junit.jupiter.api.extension.ExecutionCondition;
import org.junit.jupiter.api.extension.ExtensionContext;
import org.junit.jupiter.api.extension.InvocationInterceptor;
import org.junit.jupiter.api.extension.ReflectiveInvocationContext;
import org.junit.jupiter.api.extension.TestWatcher;

/**
 * 判题时自动生效的 JUnit 扩展，写课的人不用管。每条用例开始、结束时往事件文件追加一行：
 * 测试进程中途退出时，适配器据此知道哪条用例没跑完，再起一个进程跑剩下的。
 *
 * <p>一条用例超过限时，先中断它的线程；中断不了（死循环、等 synchronized 的锁）就记下停在哪一行并结束进程。
 */
public final class JudgeExtension
        implements ExecutionCondition, BeforeAllCallback, InvocationInterceptor, TestWatcher, AfterAllCallback {

    private static final String SKIPPED_BY_JUDGE = "lessonkit";

    /** 启动应用、准备数据的时间不算进用例限时，但也不能一直等 */
    private static final Duration SETUP_LIMIT = Duration.ofSeconds(60);

    private static final long INTERRUPT_GRACE_MS = 500;

    private static final Path EVENTS = path("MLL_JUDGE_EVENTS");
    private static final boolean PREPARE = System.getenv("MLL_JUDGE_PREPARE") != null;
    private static final Duration CASE_LIMIT =
            Duration.ofMillis(Long.parseLong(System.getenv().getOrDefault("MLL_CASE_TIMEOUT_MS", "5000")));

    /** 上一个测试进程已经跑完的用例 */
    private static final Set<String> DONE = new HashSet<>();

    private static final Object LOCK = new Object();
    private static String currentKey;
    private static Watch watch;
    /** 当前用例里因为内存不足结束的别的线程 */
    private static volatile Explain.Result lost;

    /** 正在看着的一段代码。 */
    private static final class Watch {
        final Thread thread;
        final Duration limit;
        final long deadline;
        final boolean setup;
        Explain.Result expired;
        long interruptedAt;

        Watch(Thread thread, Duration limit, boolean setup) {
            this.thread = thread;
            this.limit = limit;
            this.setup = setup;
            this.deadline = System.nanoTime() + limit.toNanos();
        }
    }

    static {
        if (EVENTS != null) {
            loadFinished();
            Memory.prepare();
            reportLostThreads();
            Runtime.getRuntime().addShutdownHook(new Thread(JudgeExtension::explainExit, "lessonkit-exit"));
            Thread watcher = new Thread(JudgeExtension::keepWatch, "lessonkit-watch");
            watcher.setDaemon(true);
            watcher.start();
        }
    }

    @Override
    public ConditionEvaluationResult evaluateExecutionCondition(ExtensionContext context) {
        Optional<Method> method = context.getTestMethod();
        if (EVENTS == null) return ConditionEvaluationResult.enabled("");
        // 只下载依赖：连测试类都不准备，不启动应用
        if (PREPARE) return ConditionEvaluationResult.disabled(SKIPPED_BY_JUDGE);
        if (method.isEmpty()) return ConditionEvaluationResult.enabled("");
        String key = key(context);
        if (DONE.contains(key)) return ConditionEvaluationResult.disabled(SKIPPED_BY_JUDGE);
        synchronized (LOCK) {
            currentKey = key;
            watch = new Watch(Thread.currentThread(), SETUP_LIMIT, true);
            lost = null;
            Memory.forget();
        }
        write("start", key, null, null);
        return ConditionEvaluationResult.enabled("");
    }

    /** Spring 应用在第一条用例开始之前启动，这段时间也要看着。 */
    @Override
    public void beforeAll(ExtensionContext context) {
        synchronized (LOCK) {
            watch = new Watch(Thread.currentThread(), SETUP_LIMIT, true);
        }
    }

    // ---- 限时：构造测试类、@BeforeEach、用例、@AfterEach 都可能调用练习代码 ----

    @Override
    public <T> T interceptTestClassConstructor(
            Invocation<T> invocation,
            ReflectiveInvocationContext<java.lang.reflect.Constructor<T>> invocationContext,
            ExtensionContext context)
            throws Throwable {
        return limited(invocation, CASE_LIMIT);
    }

    @Override
    public void interceptBeforeAllMethod(
            Invocation<Void> invocation, ReflectiveInvocationContext<Method> method, ExtensionContext context)
            throws Throwable {
        limited(invocation, SETUP_LIMIT);
    }

    @Override
    public void interceptBeforeEachMethod(
            Invocation<Void> invocation, ReflectiveInvocationContext<Method> method, ExtensionContext context)
            throws Throwable {
        limited(invocation, CASE_LIMIT);
    }

    @Override
    public void interceptTestMethod(
            Invocation<Void> invocation, ReflectiveInvocationContext<Method> method, ExtensionContext context)
            throws Throwable {
        limited(invocation, CASE_LIMIT);
    }

    @Override
    public void interceptTestTemplateMethod(
            Invocation<Void> invocation, ReflectiveInvocationContext<Method> method, ExtensionContext context)
            throws Throwable {
        limited(invocation, CASE_LIMIT);
    }

    @Override
    public <T> T interceptTestFactoryMethod(
            Invocation<T> invocation, ReflectiveInvocationContext<Method> method, ExtensionContext context)
            throws Throwable {
        return limited(invocation, CASE_LIMIT);
    }

    @Override
    public void interceptDynamicTest(
            Invocation<Void> invocation, DynamicTestInvocationContext dynamic, ExtensionContext context)
            throws Throwable {
        // 动态用例不会通知 TestWatcher，在这里记
        try {
            limited(invocation, CASE_LIMIT);
            finish("pass", context, null);
        } catch (Throwable thrown) {
            finish("fail", context, thrown);
            throw thrown;
        }
    }

    @Override
    public void interceptAfterEachMethod(
            Invocation<Void> invocation, ReflectiveInvocationContext<Method> method, ExtensionContext context)
            throws Throwable {
        limited(invocation, CASE_LIMIT);
    }

    private static <T> T limited(Invocation<T> invocation, Duration limit) throws Throwable {
        if (EVENTS == null) return invocation.proceed();
        Watch mine = new Watch(Thread.currentThread(), limit, limit == SETUP_LIMIT);
        Watch outer;
        synchronized (LOCK) {
            outer = watch;
            watch = mine;
        }
        Throwable failure = null;
        T result = null;
        try {
            result = invocation.proceed();
        } catch (Throwable thrown) {
            failure = thrown;
        }
        synchronized (LOCK) {
            watch = outer == null ? null : new Watch(outer.thread, outer.limit, outer.setup);
            // 被中断过的用例不管怎样结束都算超时，并清掉中断标记，免得影响下一条
            if (mine.expired != null) {
                Thread.interrupted();
                failure = new GradeFailure(mine.expired.message(), mine.expired.expected(), mine.expired.actual());
            }
        }
        // JUnit 遇到内存不足会停下整个测试，换成普通的失败
        OutOfMemoryError exhausted = Memory.in(failure);
        if (exhausted != null) {
            Explain.Result reason = Memory.explain(exhausted);
            failure = new GradeFailure(reason.message(), reason.expected(), reason.actual());
        }
        // 堆满时类加载不了，抛出来的可能是别的错误，里面看不到内存不足
        if (Memory.hides(failure)) {
            Explain.Result reason = Memory.explain(new OutOfMemoryError("Java heap space"));
            failure = new GradeFailure(reason.message(), reason.expected(), reason.actual());
        }
        if (failure instanceof GradeFailure reason && Memory.stillExhausted()) {
            stop(new Explain.Result(reason.note(), reason.expected(), reason.actual()));
        }
        if (failure != null) throw failure;
        return result;
    }

    /** 记下正在运行的用例为什么不通过，结束进程。判题适配器会另起一个进程跑剩下的。 */
    private static void stop(Explain.Result reason) {
        synchronized (LOCK) {
            if (currentKey != null) write("fail", currentKey, reason, null);
            else write("class", "", reason, null);
            Runtime.getRuntime().halt(98);
        }
    }

    /** 别的线程因为内存不足结束了，用例还在等它的结果：原因是内存，不是超时。 */
    private static void reportLostThreads() {
        if (Thread.getDefaultUncaughtExceptionHandler() != null) return;
        Thread.setDefaultUncaughtExceptionHandler((thread, thrown) -> {
            OutOfMemoryError exhausted = Memory.in(thrown);
            // 堆满时测试工具自己的线程也会失败，那不是原因
            Explain.Result reason = exhausted == null ? null : Memory.explain(exhausted);
            if (reason != null && Explain.locate(exhausted.getStackTrace()) != null) {
                lost = reason;
                if (Memory.full()) stop(lost);
            }
            // 和 Java 默认的输出一样
            System.err.print("Exception in thread \"" + thread.getName() + "\" ");
            thrown.printStackTrace();
        });
    }

    private static void keepWatch() {
        int failures = 0;
        while (true) {
            try {
                Thread.sleep(10);
                checkWatch();
            } catch (InterruptedException e) {
                return;
            } catch (OutOfMemoryError e) {
                Memory.release();
                failures++;
                // 连说明都写不出来：结束进程，由适配器说明
                if (failures > 5) {
                    System.err.println("java.lang.OutOfMemoryError");
                    Runtime.getRuntime().halt(98);
                }
            }
        }
    }

    private static void checkWatch() {
        synchronized (LOCK) {
            Watch now = watch;
            if (now == null || currentKey == null && !now.setup) return;
            Memory.watch(now.thread);
            if (now.expired == null) {
                if (System.nanoTime() < now.deadline) return;
                if (Memory.full()) {
                    Memory.release();
                    stop(lost != null ? lost : Memory.explainFull(Threads.describeStuck(now.thread)));
                }
                String limit = Grade.seconds(now.limit);
                now.expired =
                        new Explain.Result(
                                now.setup
                                        ? "启动应用或准备数据用了 " + limit + "还没完成，已强制结束"
                                        : "这条用例运行了 " + limit + "还没结束，已强制结束",
                                limit + "内结束",
                                Threads.describeStuck(now.thread));
                if (lost != null) now.expired = lost;
                now.interruptedAt = System.nanoTime();
                now.thread.interrupt();
            } else if (System.nanoTime() - now.interruptedAt > INTERRUPT_GRACE_MS * 1_000_000) {
                stop(now.expired);
            }
        }
    }

    // ---- 结果 ----

    @Override
    public void testSuccessful(ExtensionContext context) {
        finish("pass", context, null);
    }

    @Override
    public void testFailed(ExtensionContext context, Throwable cause) {
        finish("fail", context, cause);
    }

    @Override
    public void testAborted(ExtensionContext context, Throwable cause) {
        // 只有判题代码能声明「这个系统上不检查」，练习代码自己跳过的算没满足
        Explain.Result own = Explain.skippedByLearner(cause);
        if (own != null) {
            synchronized (LOCK) {
                currentKey = null;
                watch = null;
            }
            write("fail", key(context), own, cause);
            return;
        }
        skip(context, String.valueOf(cause.getMessage()));
    }

    @Override
    public void testDisabled(ExtensionContext context, Optional<String> reason) {
        if (reason.isPresent() && reason.get().contains(SKIPPED_BY_JUDGE)) return;
        skip(context, reason.orElse(""));
    }

    /** 原因里写着「这个系统上不检查：…」的，由适配器单独列出，不算没有结论 */
    private static void skip(ExtensionContext context, String reason) {
        synchronized (LOCK) {
            currentKey = null;
            watch = null;
        }
        write("skip", key(context), new Explain.Result(reason, "", ""), null);
    }

    /** @BeforeAll 或整个测试类没能准备好时，里面的用例一条都不会开始，把原因记在类上。 */
    @Override
    public void afterAll(ExtensionContext context) {
        context.getExecutionException().ifPresent(thrown -> write("class", "", Explain.of(thrown), thrown));
    }

    private static void finish(String type, ExtensionContext context, Throwable cause) {
        synchronized (LOCK) {
            currentKey = null;
            watch = null;
        }
        write(type, key(context), cause == null ? null : Explain.of(cause), cause);
    }

    /**
     * 代码调用了 System.exit 时，调用它的线程正停在 exit 里，能看到是哪一行。
     * 测试全部跑完后，测试工具自己也会调用 System.exit，那时没有正在运行的用例，也找不到练习代码的位置。
     */
    private static void explainExit() {
        String key;
        synchronized (LOCK) {
            key = currentKey;
        }
        for (StackTraceElement[] stack : Thread.getAllStackTraces().values()) {
            boolean exiting = false;
            for (StackTraceElement frame : stack) {
                exiting |= frame.getClassName().equals("java.lang.Runtime") && frame.getMethodName().equals("exit");
            }
            String at = Explain.locate(stack);
            if (!exiting || key == null && at == null) continue;
            write(
                    key == null ? "class" : "fail",
                    key == null ? "" : key,
                    new Explain.Result(
                            "代码调用了 System.exit，整个 Java 进程直接退出了，后面的代码都没有机会执行",
                            "出错时抛出异常，由 main 决定要不要退出",
                            at == null ? "测试进程被 System.exit 结束" : at + "调用了 System.exit"),
                    null);
            return;
        }
    }

    // ---- 事件文件：每行一个 JSON ----

    private static String key(ExtensionContext context) {
        // @Nested 里的用例也算在最外层的测试类上，和适配器从源码里列出的一致
        Class<?> type = context.getRequiredTestClass();
        while (type.getEnclosingClass() != null) type = type.getEnclosingClass();
        return type.getSimpleName() + "#" + context.getRequiredTestMethod().getName();
    }

    private static synchronized void write(
            String type, String key, Explain.Result result, Throwable thrown) {
        if (EVENTS == null) return;
        StringBuilder line = new StringBuilder("{\"type\":").append(quote(type)).append(",\"key\":").append(quote(key));
        if (result != null) {
            line.append(",\"message\":").append(quote(result.message()));
            line.append(",\"expected\":").append(quote(result.expected()));
            line.append(",\"actual\":").append(quote(result.actual()));
        }
        if (thrown != null) line.append(",\"stack\":").append(quote(Explain.stackTrace(thrown)));
        if (thrown instanceof GradeFailure failure && failure.maven() != null) {
            GradeFailure.MavenRun run = failure.maven();
            line.append(",\"maven\":{\"dir\":").append(quote(run.dir()));
            line.append(",\"shown\":").append(quote(run.shown()));
            line.append(",\"output\":").append(quote(run.output())).append("}");
        }
        line.append("}\n");
        try {
            Files.writeString(
                    EVENTS, line, StandardCharsets.UTF_8, StandardOpenOption.CREATE, StandardOpenOption.APPEND);
        } catch (IOException e) {
            System.err.println("lessonkit 不能写判题结果：" + e);
        }
    }

    /** 适配器再起一个进程之前，把已经有结果的用例记成 done */
    private static void loadFinished() {
        try {
            if (!Files.exists(EVENTS)) return;
            for (String line : Files.readAllLines(EVENTS, StandardCharsets.UTF_8)) {
                if (line.startsWith("{\"type\":\"done\",\"key\":\"")) {
                    DONE.add(line.substring("{\"type\":\"done\",\"key\":\"".length(), line.indexOf("\"}")));
                }
            }
        } catch (IOException e) {
            System.err.println("lessonkit 不能读判题结果：" + e);
        }
    }

    private static String quote(String text) {
        StringBuilder out = new StringBuilder("\"");
        for (char c : text.toCharArray()) {
            switch (c) {
                case '"' -> out.append("\\\"");
                case '\\' -> out.append("\\\\");
                case '\n' -> out.append("\\n");
                case '\r' -> out.append("\\r");
                case '\t' -> out.append("\\t");
                default -> {
                    if (c < 0x20 || Character.isSurrogate(c)) out.append(String.format("\\u%04x", (int) c));
                    else out.append(c);
                }
            }
        }
        return out.append('"').toString();
    }

    private static Path path(String variable) {
        String value = System.getenv(variable);
        return value == null ? null : Path.of(value);
    }
}
