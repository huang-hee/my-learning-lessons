package mll.lessonkit;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.PrintStream;
import java.io.UncheckedIOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.Arrays;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.function.Predicate;
import java.util.stream.Collectors;

/**
 * Java 课判题代码共用的断言：失败时都给出三段式说明。
 *
 * <p>判题适配器（packages/lesson-cli/src/java.ts）把这个包的源码放进练习的临时副本一起编译，
 * 判题代码直接 import，练习的 pom.xml 不用加依赖。
 */
public final class Grade {
    private Grade() {}

    /** 可以抛出任何异常、没有返回值的一段代码。 */
    @FunctionalInterface
    public interface Action {
        void run() throws Exception;
    }

    /** 写成 {@code throw Grade.failure(…)}，编译器知道后面的代码不会执行。 */
    public static GradeFailure failure(String note, Object expected, Object actual) {
        return new GradeFailure(note, text(expected), text(actual));
    }

    /**
     * 用例自己启动 Maven 构建一个工程，构建没有成功：说明由判题适配器按 Maven 的输出来写，和练习自己编译不过时一样，
     * 有中文说明、行号和相对练习目录的路径。写成 {@code throw Grade.buildFailed(…)}。
     *
     * @param note 做的是什么，如「工程构建没有成功」
     * @param dir 构建的目录，可以是复制出来的临时目录
     * @param shown 这个目录对应练习里的哪个目录，如 notes；空字符串是练习目录本身，编译的是学习者自己写的测试
     * @param output Maven 的全部输出
     */
    public static GradeFailure buildFailed(String note, Path dir, String shown, String output) {
        String real;
        try {
            // Maven 输出的是解析过符号链接的路径
            real = dir.toRealPath().toString();
        } catch (IOException e) {
            real = dir.toAbsolutePath().normalize().toString();
        }
        String errors = output.lines().filter(line -> line.startsWith("[ERROR]")).limit(6).collect(Collectors.joining("\n"));
        return new GradeFailure(
                note,
                shown.isEmpty() ? "在练习目录里运行 mvn test 能成功" : "在 " + shown + " 里运行 mvn package 能成功",
                errors.isEmpty() ? output.strip() : errors,
                new GradeFailure.MavenRun(real, shown, output));
    }

    /**
     * 问题出在这台电脑上（端口被占、连到了别的程序、临时数据库没起来）：整次判题没有结论，不算练习没有满足要求，
     * 判题命令会自动再判一次。写成 {@code throw Grade.environment(…)}。
     */
    public static GradeFailure environment(String problem) {
        String file = System.getenv("MLL_JUDGE_ENVIRONMENT");
        if (file != null) {
            try {
                Files.writeString(Path.of(file), problem);
            } catch (IOException e) {
                throw new UncheckedIOException(e);
            }
        }
        return failure(problem, "判题的环境正常", "这不是练习代码的问题");
    }

    /**
     * 确认 127.0.0.1 的这个端口上就是判题启动的服务：请求 path，得到的内容要是 mark。
     *
     * <p>mark 用 {@code UUID.randomUUID()} 这样的随机值，由判题自己加的过滤器或 Tomcat 的 Valve 回答，
     * 不经过练习的代码。得到别的内容或连不上，按判题环境的问题报告。
     */
    public static void confirmServer(int port, String path, String mark) throws InterruptedException {
        URI uri = URI.create("http://127.0.0.1:" + port + path);
        String answer;
        try (HttpClient http = HttpClient.newHttpClient()) {
            HttpRequest request = HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(5)).build();
            answer = http.send(request, HttpResponse.BodyHandlers.ofString()).body();
        } catch (IOException e) {
            answer = e.toString();
        }
        if (mark.equals(answer)) return;
        String shown = answer.length() > 100 ? answer.substring(0, 100) + "……" : answer;
        throw environment("判题启动了服务，连 127.0.0.1:" + port + " 得到的却不是它的回答，端口可能被别的程序占了：" + shown);
    }

    /** ok 为 false 时失败。expected、actual 是字符串时原样显示。 */
    public static void check(boolean ok, String note, Object expected, Object actual) {
        if (!ok) throw failure(note, expected, actual);
    }

    /** 用 equals 比较；数组按内容比较。 */
    public static void equal(String note, Object expected, Object actual) {
        if (Objects.deepEquals(expected, actual)) return;
        String want = format(expected);
        String got = format(actual);
        if (want.equals(got)) {
            if (typeOf(expected).equals(typeOf(actual))) {
                got += "\n两边看着一样，但 equals 返回 false：检查有没有写 equals(Object)（参数是 Object，前面加 @Override）和 hashCode";
            } else {
                want += "（类型 " + typeOf(expected) + "）";
                got += "（类型 " + typeOf(actual) + "）";
            }
        }
        throw new GradeFailure(note, want, got);
    }

    /** 应当抛出 type 或它的子类，返回抛出的异常。 */
    public static <E extends Throwable> E throwsException(Class<E> type, String note, Action call) {
        try {
            call.run();
        } catch (Throwable thrown) {
            if (type.isInstance(thrown)) return type.cast(thrown);
            if (thrown instanceof GradeFailure failure) throw failure;
            // 类没能初始化、内存用完和这条检查无关，说明由 JudgeExtension 统一写
            if (thrown instanceof LinkageError broken) throw broken;
            if (Memory.in(thrown) != null) throw Memory.in(thrown);
            throw new GradeFailure(
                    note, "抛出 " + type.getSimpleName(), "抛出了 " + Explain.summary(thrown));
        }
        throw new GradeFailure(note, "抛出 " + type.getSimpleName(), "没有抛出异常，正常结束了");
    }

    /** 不应当抛出异常，返回 call 的结果。 */
    public static <T> T doesNotThrow(String note, Callable<T> call) {
        try {
            return call.call();
        } catch (GradeFailure | LinkageError failure) {
            throw failure;
        } catch (Throwable thrown) {
            if (Memory.in(thrown) != null) throw Memory.in(thrown);
            throw new GradeFailure(note, "不抛出异常", "抛出了 " + Explain.summary(thrown));
        }
    }

    public static void doesNotThrow(String note, Action call) {
        doesNotThrow(note, asCallable(call));
    }

    /**
     * 在新线程里运行 call，超过 limit 还没结束就失败，并说明停在练习代码的哪一行。
     * 事务、登录身份等保存在 ThreadLocal 里的状态不会带到新线程。
     */
    public static <T> T within(Duration limit, String note, Callable<T> call) throws Exception {
        Worker<T> task = new Worker<>(call);
        Thread worker = new Thread(task, "lessonkit-within");
        worker.setDaemon(true);
        worker.start();
        if (!task.done.await(limit.toMillis(), TimeUnit.MILLISECONDS)) {
            String where = Threads.describeStuck(worker);
            GradeFailure failure = new GradeFailure(note, seconds(limit) + "内结束", "一直没有结束。" + where);
            if (Memory.full()) {
                Explain.Result reason = Memory.explainFull(where);
                failure = new GradeFailure(reason.message(), reason.expected(), reason.actual());
            }
            worker.interrupt();
            throw failure;
        }
        // 原样抛出 call 里的异常，说明由 JudgeExtension 统一写
        if (task.failure instanceof Error error) throw error;
        if (task.failure instanceof Exception exception) throw exception;
        if (task.failure != null) throw new ExecutionException(task.failure);
        return task.result;
    }

    /**
     * 运行 call，记下它的结果或抛出的错误。不用 FutureTask：它记下错误、交出来时都要申请内存，
     * 堆满时申请不到，练习代码抛出的那个 OutOfMemoryError 连同行号就丢了，等的人只能等到超时。
     */
    private static final class Worker<T> implements Runnable {
        final CountDownLatch done = new CountDownLatch(1);
        final Callable<T> call;
        T result;
        Throwable failure;

        Worker(Callable<T> call) {
            this.call = call;
        }

        @Override
        public void run() {
            try {
                result = call.call();
            } catch (Throwable thrown) {
                failure = thrown;
            }
            done.countDown();
        }
    }

    public static void within(Duration limit, String note, Action call) throws Exception {
        within(limit, note, asCallable(call));
    }

    /**
     * 写明判题这一步在等什么：call 里等到超时（HttpTimeoutException、TimeoutException 等）时，
     * 说明写成「判题等了 5 秒没有等到……」。限时仍由 call 自己设，其他异常原样抛出。
     *
     * @param what 接在「没有等到」后面，可以带上改法，如「响应头：先返回 SseEmitter，再在别的线程里发」
     */
    public static <T> T waitingFor(String what, Callable<T> call) throws Exception {
        long started = System.nanoTime();
        try {
            return call.call();
        } catch (Exception thrown) {
            Duration waited = Duration.ofMillis(Math.round((System.nanoTime() - started) / 1e8) * 100);
            Explain.Result reason = Explain.timeout(thrown, what, waited);
            if (reason == null) throw thrown;
            throw new GradeFailure(reason.message(), reason.expected(), reason.actual());
        }
    }

    /** 每隔几毫秒取一次值，直到满足 done；超过 limit 仍不满足就失败，实际写最后一次取到的值。 */
    public static <T> T eventually(
            Duration limit, String note, Object expected, Callable<T> value, Predicate<T> done)
            throws Exception {
        long deadline = System.nanoTime() + limit.toNanos();
        while (true) {
            T current = value.call();
            if (done.test(current)) return current;
            if (System.nanoTime() > deadline) {
                throw new GradeFailure(
                        note, text(expected), seconds(limit) + "后仍是：" + text(current));
            }
            Thread.sleep(5);
        }
    }

    /** 运行 call，返回这期间写到 System.out 的内容，换行统一成 \n。 */
    public static String output(Action call) throws Exception {
        PrintStream original = System.out;
        ByteArrayOutputStream buffer = new ByteArrayOutputStream();
        System.setOut(new PrintStream(buffer, true, StandardCharsets.UTF_8));
        try {
            call.run();
        } finally {
            System.setOut(original);
        }
        return buffer.toString(StandardCharsets.UTF_8).replace("\r\n", "\n");
    }

    /**
     * 运行 call，结束 1 秒后它启动的线程应当都已退出，用来检查线程池有没有关闭。
     * 看不到虚拟线程；公共的 ForkJoinPool 不算。
     */
    public static void noThreadsLeft(String note, Action call) throws Exception {
        Set<Thread> before = Thread.getAllStackTraces().keySet();
        call.run();
        long deadline = System.nanoTime() + Duration.ofSeconds(1).toNanos();
        while (true) {
            List<Thread> left = Threads.startedSince(before);
            if (left.isEmpty()) return;
            if (System.nanoTime() > deadline) {
                List<String> names = left.stream().map(Thread::getName).sorted().toList();
                throw new GradeFailure(
                        note, "用过的线程都已退出", "还有 " + left.size() + " 个线程没有退出：" + String.join("、", names));
            }
            Thread.sleep(10);
        }
    }

    /** 把值写成学习者看得懂的样子：字符串带引号，数组列出内容，异常带类型。 */
    public static String format(Object value) {
        if (value instanceof String string) return '"' + string.replace("\n", "\\n") + '"';
        if (value instanceof Character character) return "'" + character + "'";
        if (value instanceof Throwable thrown) return Explain.summary(thrown);
        if (value instanceof List<?> list) {
            return list.stream().map(Grade::format).toList().toString();
        }
        if (value != null && value.getClass().isArray()) {
            String wrapped = Arrays.deepToString(new Object[] {value});
            return wrapped.substring(1, wrapped.length() - 1);
        }
        return String.valueOf(value);
    }

    private static String text(Object value) {
        return value instanceof String string ? string : format(value);
    }

    private static String typeOf(Object value) {
        return value == null ? "null" : value.getClass().getName();
    }

    private static Callable<Void> asCallable(Action call) {
        return () -> {
            call.run();
            return null;
        };
    }

    static String seconds(Duration duration) {
        double seconds = duration.toMillis() / 1000.0;
        return (seconds == Math.rint(seconds) ? String.valueOf((long) seconds) : String.valueOf(seconds)) + " 秒";
    }
}
