package mll.lessonkit;

import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.lang.invoke.MethodHandle;
import java.lang.invoke.MethodHandles;
import java.lang.invoke.MethodType;
import java.lang.reflect.Constructor;
import java.lang.reflect.Executable;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.time.Duration;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.extension.AfterAllCallback;
import org.junit.jupiter.api.extension.BeforeAllCallback;
import org.junit.jupiter.api.extension.ConditionEvaluationResult;
import org.junit.jupiter.api.extension.DynamicTestInvocationContext;
import org.junit.jupiter.api.extension.ExecutionCondition;
import org.junit.jupiter.api.extension.ExtensionContext;
import org.junit.jupiter.api.extension.InvocationInterceptor;
import org.junit.jupiter.api.extension.ReflectiveInvocationContext;
import org.junit.jupiter.api.extension.TestWatcher;
import org.junit.platform.commons.annotation.Testable;
import org.junit.platform.commons.support.AnnotationSupport;
import org.junit.platform.commons.support.HierarchyTraversalMode;
import org.junit.platform.commons.support.ReflectionSupport;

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

    /** 看限时的线程一直出错，过了这么久就结束进程。留出时间，让碰到内存不足的线程先写它自己的说明，那里有行号 */
    private static final long WATCH_FAILING_MS = 1000;

    private static final Path EVENTS = path("MLL_JUDGE_EVENTS");
    private static final boolean PREPARE = System.getenv("MLL_JUDGE_PREPARE") != null;
    private static final Duration CASE_LIMIT =
            Duration.ofMillis(Long.parseLong(System.getenv().getOrDefault("MLL_CASE_TIMEOUT_MS", "5000")));

    /** 上一个测试进程已经跑完的用例 */
    private static final Set<String> DONE = new HashSet<>();

    /** 这个测试进程已经跑完的用例。参数化用例每一次都运行完才算 */
    private static final Set<String> FINISHED = ConcurrentHashMap.newKeySet();

    private static final Object LOCK = new Object();
    private static String currentKey;
    private static Watch watch;
    /** 当前用例里因为内存不足结束的别的线程 */
    private static volatile Explain.Result lost;

    /** 堆满到写不了说明时用：事件文件先打开，要写的内容先准备好，用的时候不再申请内存 */
    private static OutputStream emergency;
    private static byte[] classExhausted;
    private static byte[] caseExhausted;

    /** 正在看着的一段代码。 */
    private static final class Watch {
        final Thread thread;
        final long started = System.nanoTime();
        Duration limit;
        /** 还没轮到用例本身：启动应用、准备数据、创建测试类的对象 */
        final boolean setup;
        /** 在准备哪个测试类，这时没有正在运行的用例；运行用例时是 null */
        final Class<?> type;
        Explain.Result expired;
        long interruptedAt;

        Watch(Thread thread, Duration limit, boolean setup, Class<?> type) {
            this.thread = thread;
            this.limit = limit;
            this.setup = setup;
            this.type = type;
        }

        boolean overdue() {
            return System.nanoTime() - started > limit.toNanos();
        }
    }

    static {
        if (EVENTS != null) {
            loadFinished();
            Memory.prepare();
            prepareEmergency();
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
        if (method.isEmpty()) {
            // 每条用例都有结果的测试类整个跳过：只跳过用例的话，JUnit 仍会创建它的对象，卡在构造方法里的又会卡住
            boolean done = !DONE.isEmpty() && DONE.containsAll(cases(context.getRequiredTestClass()));
            return done
                    ? ConditionEvaluationResult.disabled(SKIPPED_BY_JUDGE)
                    : ConditionEvaluationResult.enabled("");
        }
        String key = key(context);
        if (DONE.contains(key)) return ConditionEvaluationResult.disabled(SKIPPED_BY_JUDGE);
        // 参数化用例每运行一次都会到这里。只在最外面登记，它关闭时才是全部运行完
        if (context.getParent().flatMap(ExtensionContext::getTestMethod).isEmpty()) {
            context.getStore(ExtensionContext.Namespace.create(JudgeExtension.class))
                    .put(key, (ExtensionContext.Store.CloseableResource) () -> FINISHED.add(key));
        }
        byte[] exhausted = exhaustedLine("fail", key);
        synchronized (LOCK) {
            currentKey = key;
            caseExhausted = exhausted;
            watch = new Watch(Thread.currentThread(), SETUP_LIMIT, true, null);
            lost = null;
            Memory.restart();
        }
        write("start", key, null, null);
        return ConditionEvaluationResult.enabled("");
    }

    /** Spring 应用在第一条用例开始之前启动，这段时间也要看着。 */
    @Override
    public void beforeAll(ExtensionContext context) {
        synchronized (LOCK) {
            watch = new Watch(Thread.currentThread(), SETUP_LIMIT, true, context.getRequiredTestClass());
        }
    }

    // ---- 限时：构造测试类、@BeforeEach、用例、@AfterEach 都可能调用练习代码 ----

    @Override
    public <T> T interceptTestClassConstructor(
            Invocation<T> invocation,
            ReflectiveInvocationContext<Constructor<T>> invocationContext,
            ExtensionContext context)
            throws Throwable {
        // JUnit 先创建对象，再问要不要运行这条用例，也不说是为哪条创建的。
        // 创建时用到的别的类，静态初始化也算在这段时间里，见 initializing
        return limited(direct(invocation, invocationContext), CASE_LIMIT, invocationContext.getTargetClass());
    }

    @Override
    public void interceptBeforeAllMethod(
            Invocation<Void> invocation, ReflectiveInvocationContext<Method> method, ExtensionContext context)
            throws Throwable {
        limited(direct(invocation, method), SETUP_LIMIT, context.getRequiredTestClass());
    }

    @Override
    public void interceptBeforeEachMethod(
            Invocation<Void> invocation, ReflectiveInvocationContext<Method> method, ExtensionContext context)
            throws Throwable {
        limited(direct(invocation, method), CASE_LIMIT);
    }

    @Override
    public void interceptTestMethod(
            Invocation<Void> invocation, ReflectiveInvocationContext<Method> method, ExtensionContext context)
            throws Throwable {
        limited(direct(invocation, method), CASE_LIMIT);
    }

    @Override
    public void interceptTestTemplateMethod(
            Invocation<Void> invocation, ReflectiveInvocationContext<Method> method, ExtensionContext context)
            throws Throwable {
        limited(direct(invocation, method), CASE_LIMIT);
    }

    @Override
    public <T> T interceptTestFactoryMethod(
            Invocation<T> invocation, ReflectiveInvocationContext<Method> method, ExtensionContext context)
            throws Throwable {
        return limited(direct(invocation, method), CASE_LIMIT);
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
        limited(direct(invocation, method), CASE_LIMIT);
    }

    private static <T> T limited(Invocation<T> invocation, Duration limit) throws Throwable {
        return limited(invocation, limit, null);
    }

    /** type 是正在准备的测试类，运行用例时是 null */
    private static <T> T limited(Invocation<T> invocation, Duration limit, Class<?> type) throws Throwable {
        if (EVENTS == null) return invocation.proceed();
        Watch mine = new Watch(Thread.currentThread(), limit, type != null, type);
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
            Memory.makeRoom();
        }
        try {
            failure = settle(mine, outer, failure);
        } catch (OutOfMemoryError e) {
            // 腾出来的内存又被别的线程用完了。抛出去的话测试工具会调用 System.exit，看着像是练习代码调用的
            haltExhausted(e);
            throw e;
        }
        if (failure != null) throw failure;
        return result;
    }

    /**
     * 换成不经反射的调用，练习代码抛出的错误原样传出来。JUnit 用反射调用，练习代码抛出错误时要新建一个对象把它包起来；
     * 堆满时这个对象也申请不到，抛出来的是另一个 OutOfMemoryError，练习代码的那个连同行号就丢了。
     *
     * <p>要用的对象都在调用之前准备好。准备不了，或者里层还有别的拦截器，仍由 JUnit 调用。
     */
    @SuppressWarnings("unchecked")
    private static <T> Invocation<T> direct(
            Invocation<T> invocation, ReflectiveInvocationContext<? extends Executable> context) {
        if (EVENTS == null) return invocation;
        try {
            if (!innermost(invocation)) return invocation;
            MethodHandle handle = handle(context);
            return () -> {
                // JUnit 要求每个拦截器要么继续调用，要么说明跳过
                invocation.skip();
                try {
                    return (T) handle.invokeExact();
                } catch (InvocationTargetException wrapped) {
                    throw underlying(wrapped);
                }
            };
        } catch (Throwable e) {
            // 练习代码还没有运行，这里不会接住它抛出的异常。前面的用例占满了堆时，准备句柄可能抛出各种错误
            return invocation;
        }
    }

    /**
     * 测试方法自己用反射调用代码，包装原样抛出来时，和 JUnit 一样换成里层的异常：
     * 里层是「假设不成立」时才会记成跳过，判题代码自带的异常处理器也只认里层的。
     */
    private static Throwable underlying(Throwable thrown) {
        Throwable cause = thrown;
        while (cause instanceof InvocationTargetException wrapped) cause = wrapped.getTargetException();
        return cause;
    }

    /**
     * 判题扩展是不是最里层的拦截器。自己调用测试方法会跳过里层的，它们就不执行了，也没有任何提示。
     * JUnit 只把 ValidatingInvocation 直接交给最里层的那个，不管拦截器是用注解还是配置文件登记的。
     * 这是它内部的类名：认不出来时当作里层还有，不会跳过别人的。
     */
    private static boolean innermost(Invocation<?> invocation) {
        return invocation.getClass().getName().endsWith("InvocationInterceptorChain$ValidatingInvocation");
    }

    /** 绑定好对象和参数的方法或构造方法，不用再传参数。 */
    private static MethodHandle handle(ReflectiveInvocationContext<? extends Executable> context)
            throws IllegalAccessException {
        Executable executable = context.getExecutable();
        executable.setAccessible(true);
        MethodHandles.Lookup lookup = MethodHandles.lookup();
        MethodHandle handle = executable instanceof Constructor<?> constructor
                ? lookup.unreflectConstructor(constructor)
                : lookup.unreflect((Method) executable);
        // 可变参数在 JUnit 给的参数里已经是数组
        handle = handle.asFixedArity();
        if (executable instanceof Method && !Modifier.isStatic(executable.getModifiers())) {
            handle = handle.bindTo(context.getTarget().orElseThrow());
        }
        return MethodHandles.insertArguments(handle, 0, context.getArguments().toArray())
                .asType(MethodType.methodType(Object.class));
    }

    /** 一段代码运行完了：换回外面那一层的限时，失败的原因是内存不足时写成说明。 */
    private static Throwable settle(Watch mine, Watch outer, Throwable failure) {
        synchronized (LOCK) {
            watch = outer == null ? null : new Watch(outer.thread, outer.limit, outer.setup, outer.type);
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
        return failure;
    }

    /**
     * 记下正在运行的用例为什么不通过，结束进程。判题适配器会另起一个进程跑剩下的。
     * 卡在准备测试类时，这个类里还没有结果的用例都是这个原因；别的测试类不受影响，留给下一个进程。
     * 例外是第二个及以后的对象在构造方法里把内存用完：settle 已经换回外面那一层，外面没有在看的代码，
     * 不知道是哪个类，记成整次判题的问题，别的测试类里没有结果的用例也算不通过。
     */
    private static void stop(Explain.Result reason) {
        synchronized (LOCK) {
            if (currentKey != null) {
                write("fail", currentKey, reason, null);
            } else if (watch != null && watch.type != null) {
                for (String key : cases(watch.type)) {
                    if (!DONE.contains(key) && !FINISHED.contains(key)) write("fail", key, reason, null);
                }
            } else {
                write("class", "", reason, null);
            }
            Runtime.getRuntime().halt(98);
        }
    }

    /** 别的线程因为内存不足结束了，用例还在等它的结果：原因是内存，不是超时。 */
    private static void reportLostThreads() {
        if (Thread.getDefaultUncaughtExceptionHandler() != null) return;
        Thread.setDefaultUncaughtExceptionHandler((thread, thrown) -> {
            // 堆满时测试工具自己的线程也会失败，那不是原因。写说明的内存要留给练习代码的线程，这时不能放掉
            OutOfMemoryError exhausted = Threads.isTool(thread) ? null : Memory.in(thrown);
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
        boolean failing = false;
        long failingSince = 0;
        while (true) {
            try {
                Thread.sleep(10);
                checkWatch();
                failing = false;
            } catch (InterruptedException e) {
                return;
            } catch (Throwable e) {
                // 这个线程没了，卡住的用例就再也没有人结束。堆满时抛出来的不一定是 OutOfMemoryError，都要接住；
                // 这里也不能申请内存，否则会从这里再抛出去
                Memory.releaseWatcher();
                if (!failing) failingSince = System.nanoTime();
                failing = true;
                if (System.nanoTime() - failingSince > WATCH_FAILING_MS * 1_000_000) haltExhausted(e);
            }
        }
    }

    private static void prepareEmergency() {
        try {
            emergency = new FileOutputStream(EVENTS.toFile(), true);
            // 先写一次空的，把写文件要用的类都加载好
            emergency.write(new byte[0]);
        } catch (IOException e) {
            System.err.println("lessonkit 不能写判题结果：" + e);
        }
        classExhausted = exhaustedLine("class", "");
    }

    /** 前面加换行：别的线程可能刚好写到一半 */
    private static byte[] exhaustedLine(String type, String key) {
        return ("\n" + line(type, key, Memory.prepared(), null)).getBytes(StandardCharsets.UTF_8);
    }

    /** 连说明都写不出来：写下先准备好的那一条，结束进程。堆满时从头到尾不申请内存。 */
    private static void haltExhausted(Throwable cause) {
        synchronized (LOCK) {
            // 用例刚好在这时结束了
            if (watch == null) return;
            try {
                if (Memory.nearlyFull()) {
                    writePrepared();
                } else {
                    cause.printStackTrace();
                }
            } catch (Throwable e) {
                // 写不了也要结束进程，由适配器说明
            } finally {
                Runtime.getRuntime().halt(98);
            }
        }
    }

    private static void writePrepared() throws IOException {
        if (emergency != null) emergency.write(currentKey == null ? classExhausted : caseExhausted);
    }

    private static void checkWatch() {
        synchronized (LOCK) {
            Watch now = watch;
            if (now == null || currentKey == null && !now.setup) return;
            Memory.watch(now.thread);
            if (now.expired == null) {
                if (!now.overdue()) return;
                if (now.limit != SETUP_LIMIT && initializing(now)) {
                    now.limit = SETUP_LIMIT;
                    return;
                }
                if (Memory.full()) {
                    Memory.releaseWatcher();
                    stop(lost != null ? lost : Memory.explainFull(Threads.describeStuck(now.thread)));
                }
                String limit = Grade.seconds(now.limit);
                now.expired =
                        new Explain.Result(
                                overdueNote(now, limit),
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

    private static String overdueNote(Watch watch, String limit) {
        if (!watch.setup) return "这条用例运行了 " + limit + "还没结束，已强制结束";
        // 准备阶段只有创建对象按单条用例的限时算。比较的是不是同一个对象，不能改成 equals：
        // 课程可以把单条限时也设成 60 秒，那时创建对象超时仍要说创建对象
        String what = watch.limit == SETUP_LIMIT ? "启动应用或准备数据" : "创建测试对象（构造方法或字段初始化）";
        return what + "用了 " + limit + "还没完成，已强制结束";
    }

    /**
     * 创建对象时停在测试类自己的静态初始化里。静态字段常用来启动数据库、应用，和 @BeforeAll 一样算准备数据，
     * 却要到第一次创建对象时才执行。只认测试类和它的父类：练习代码里别的类的静态初始化卡住，和构造方法卡住一样，
     * 不放宽。
     */
    private static boolean initializing(Watch now) {
        if (now.type == null) return false;
        Set<String> types = new HashSet<>();
        for (Class<?> type = now.type; type != null; type = type.getSuperclass()) types.add(type.getName());
        for (StackTraceElement frame : now.thread.getStackTrace()) {
            if (frame.getMethodName().equals("<clinit>") && types.contains(frame.getClassName())) return true;
        }
        return false;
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
        Memory.makeRoom();
        try {
            describeExit(key);
        } catch (OutOfMemoryError e) {
            exitExhausted(key);
        }
    }

    /** 用例还在运行，调用 System.exit 的却不是练习代码，堆又满了：是测试工具碰到内存不足，自己退出的。 */
    private static void exitExhausted(String key) {
        synchronized (LOCK) {
            // 用例可能刚好在这时结束：它有自己的结果，准备好的那条不能记到别的用例或整个类上
            if (key == null || !key.equals(currentKey)) return;
            try {
                writePrepared();
            } catch (IOException e) {
                System.err.println("lessonkit 不能写判题结果：" + e);
            }
        }
    }

    private static void describeExit(String key) {
        for (StackTraceElement[] stack : Thread.getAllStackTraces().values()) {
            boolean exiting = false;
            for (StackTraceElement frame : stack) {
                exiting |= frame.getClassName().equals("java.lang.Runtime") && frame.getMethodName().equals("exit");
            }
            String at = Explain.locate(stack);
            if (!exiting || key == null && at == null) continue;
            if (at == null && Memory.full()) {
                exitExhausted(key);
                return;
            }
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
        return key(context.getRequiredTestClass(), context.getRequiredTestMethod());
    }

    private static String key(Class<?> testClass, Method method) {
        // @Nested 里的用例也算在最外层的测试类上，和适配器从源码里列出的一致
        Class<?> type = testClass;
        while (type.getEnclosingClass() != null) type = type.getEnclosingClass();
        return type.getSimpleName() + "#" + method.getName();
    }

    /** 测试类里的全部用例，包括继承来的和 @Nested 里的。 */
    private static Set<String> cases(Class<?> type) {
        Set<String> keys = new LinkedHashSet<>();
        for (Method method :
                AnnotationSupport.findAnnotatedMethods(type, Testable.class, HierarchyTraversalMode.TOP_DOWN)) {
            keys.add(key(type, method));
        }
        for (Class<?> nested :
                ReflectionSupport.findNestedClasses(type, inner -> AnnotationSupport.isAnnotated(inner, Nested.class))) {
            keys.addAll(cases(nested));
        }
        return keys;
    }

    private static synchronized void write(
            String type, String key, Explain.Result result, Throwable thrown) {
        if (EVENTS == null) return;
        try {
            Files.writeString(
                    EVENTS,
                    line(type, key, result, thrown),
                    StandardCharsets.UTF_8,
                    StandardOpenOption.CREATE,
                    StandardOpenOption.APPEND);
        } catch (IOException e) {
            System.err.println("lessonkit 不能写判题结果：" + e);
        }
    }

    private static CharSequence line(String type, String key, Explain.Result result, Throwable thrown) {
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
        return line.append("}\n");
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
