package com.mll.lesson;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.lang.management.ManagementFactory;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import mll.lessonkit.Grade;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class GradeTest {
    @TempDir static Path temp;

    private static final String SHORT_LOG =
            """
            [0.004s][info][gc] Using G1
            [0.051s][info][gc] GC(0) Pause Young (Normal) (G1 Evacuation Pause) 24M->23M(128M) 5.740ms
            [0.085s][info][gc] GC(5) Pause Young (Concurrent Start) (G1 Humongous Allocation) 87M->69M(128M) 2.201ms
            [0.104s][info][gc] GC(6) Pause Remark 94M->77M(128M) 0.778ms
            [1.306s][info][gc] GC(9) Pause Full (G1 Compaction Pause) 127M->120M(128M) 38.105ms
            [1.501s][info][gc] GC(10) Pause Full (System.gc()) 121M->60M(128M) 21.050ms
            """;

    private static final String FULL_LOG =
            """
            [0.004s][info][gc,init] Heap Max Capacity: 128M
            [0.045s][info][gc,start    ] GC(0) Pause Young (Normal) (G1 Evacuation Pause)
            [0.046s][info][gc,task     ] GC(0) Using 3 workers of 14 for evacuation
            [0.051s][info][gc,phases   ] GC(0)   Pre Evacuate Collection Set: 0.07ms
            [0.051s][info][gc,phases   ] GC(0)   Evacuate Collection Set: 5.15ms
            [0.051s][info][gc,heap     ] GC(0) Eden regions: 23->0(14)
            [0.051s][info][gc,metaspace] GC(0) Metaspace: 230K(384K)->230K(384K) NonClass: 218K(256K)->218K(256K)
            [0.051s][info][gc          ] GC(0) Pause Young (Normal) (G1 Evacuation Pause) 24M->23M(128M) 5.740ms
            [0.051s][info][gc,cpu      ] GC(0) User=0.01s Sys=0.01s Real=0.01s
            [0.085s][info][gc          ] GC(6) Concurrent Mark Cycle
            [0.103s][info][gc,marking  ] GC(6) Concurrent Mark From Roots 17.411ms
            [0.104s][info][gc,start    ] GC(6) Pause Remark
            [0.104s][info][gc          ] GC(6) Pause Remark 94M->77M(128M) 0.778ms
            [0.112s][info][gc          ] GC(6) Concurrent Mark Cycle 27.243ms
            """;

    @Test
    @DisplayName("pauses 从日志里按顺序取出每次停顿：种类、回收前后的大小、堆大小、毫秒数")
    void parsesPauses() {
        List<GcLog.Pause> expected =
                List.of(
                        new GcLog.Pause("Young (Normal) (G1 Evacuation Pause)", 24, 23, 128, 5.74),
                        new GcLog.Pause(
                                "Young (Concurrent Start) (G1 Humongous Allocation)",
                                87,
                                69,
                                128,
                                2.201),
                        new GcLog.Pause("Remark", 94, 77, 128, 0.778),
                        new GcLog.Pause("Full (G1 Compaction Pause)", 127, 120, 128, 38.105),
                        new GcLog.Pause("Full (System.gc())", 121, 60, 128, 21.05));
        List<GcLog.Pause> actual = GcLog.pauses(SHORT_LOG.lines());
        Grade.check(actual != null, "pauses 返回了 null", "一个列表", "null");
        Grade.equal("从 5 行停顿里取出的条数不对", expected.size(), actual.size());
        for (int i = 0; i < expected.size(); i++) {
            Grade.equal("第 " + (i + 1) + " 次停顿取得不对", expected.get(i), actual.get(i));
        }
    }

    @Test
    @DisplayName("pauses 只算带耗时的停顿，开始行、停顿里的各阶段和并发标记都不算")
    void ignoresOtherLines() {
        List<GcLog.Pause> actual =
                Grade.doesNotThrow(
                        "读 -Xlog:gc* 的日志时抛出了异常", () -> GcLog.pauses(FULL_LOG.lines()));
        Grade.equal(
                "这份 -Xlog:gc* 日志里只有两次停顿：一次 Young，一次 Remark",
                List.of("Young (Normal) (G1 Evacuation Pause)", "Remark"),
                actual == null ? null : actual.stream().map(GcLog.Pause::kind).toList());
    }

    @Test
    @DisplayName("summarize 给出次数、Full GC 次数、总停顿和最长停顿，没有停顿时都是 0")
    void summarizes() {
        List<GcLog.Pause> pauses =
                List.of(
                        new GcLog.Pause("Young (Normal) (G1 Evacuation Pause)", 24, 23, 128, 5.5),
                        new GcLog.Pause("Full (G1 Compaction Pause)", 127, 120, 128, 38.25),
                        new GcLog.Pause("Remark", 94, 77, 128, 0.25));
        Grade.equal(
                "三次停顿 5.5、38.25、0.25 毫秒，汇总不对",
                new GcLog.Summary(3, 1, 44.0, 38.25),
                GcLog.summarize(pauses));
        Grade.equal(
                "没有任何停顿时，汇总不对", new GcLog.Summary(0, 0, 0, 0), GcLog.summarize(List.of()));
    }

    static List<Message> gradeMessages(int count, String text) {
        List<Message> messages = new ArrayList<>();
        for (int i = 0; i < count; i++) {
            messages.add(new Message(i % 2 == 0 ? "user" : "assistant", i + "号 " + text));
        }
        return messages;
    }

    @Test
    @DisplayName("导出 2000 条消息，写出的内容不变，不关闭传入的流，分配的内存不超过 10 MB")
    void exportsWithoutWaste() throws Exception {
        List<Message> messages = gradeMessages(2000, "你好，world ".repeat(8));
        String expected =
                messages.stream()
                        .map(message -> message.role() + "：" + message.text() + "\n")
                        .collect(Collectors.joining());
        var closed = new AtomicBoolean();
        var small =
                new ByteArrayOutputStream() {
                    @Override
                    public void close() {
                        closed.set(true);
                    }
                };
        TranscriptExporter.export(messages.subList(0, 2), small);
        Grade.equal(
                "导出前两条消息，写出的文字不对",
                messages.subList(0, 2).stream()
                        .map(message -> message.role() + "：" + message.text() + "\n")
                        .collect(Collectors.joining()),
                small.toString(StandardCharsets.UTF_8));

        Grade.check(
                !closed.get(),
                "export 把传入的流关掉了。流是调用方打开的，调用方可能还要接着写",
                "只 flush，不 close",
                "调用了 out.close()，用 try-with-resources 包住 Writer 也会关掉它");

        var out = new ByteArrayOutputStream(1024 * 1024);
        var threads = (com.sun.management.ThreadMXBean) ManagementFactory.getThreadMXBean();
        long before = threads.getTotalThreadAllocatedBytes();
        TranscriptExporter.export(messages, out);
        long megabytes = (threads.getTotalThreadAllocatedBytes() - before) / 1024 / 1024;
        Grade.check(
                out.toString(StandardCharsets.UTF_8).equals(expected),
                "2000 条消息全部导出后，内容和原来不一样",
                expected.length() + " 个字符，每条一行",
                out.toString(StandardCharsets.UTF_8).length() + " 个字符");
        Grade.check(
                megabytes <= 10,
                "导出 2000 条消息，输出只有 " + out.size() / 1024 + " KB，过程中却分配了很多内存",
                "不超过 10 MB",
                megabytes + " MB");
    }

    @Test
    @DisplayName("反复导出几 MB 的记录，GC 日志里没有出现大对象")
    void exportsWithoutHumongous() throws Exception {
        Path log = temp.resolve("humongous.log");
        Run run =
                gradeRun(
                        List.of(
                                "-Xms64m",
                                "-Xmx64m",
                                "-XX:+UseG1GC",
                                "-XX:G1HeapRegionSize=1m",
                                "-Xlog:gc,gc+heap=info:file=" + log),
                        "export",
                        10);
        int most = 0;
        Matcher regions =
                Pattern.compile("Humongous regions: (\\d+)->").matcher(gradeRead(log));
        while (regions.find()) most = Math.max(most, Integer.parseInt(regions.group(1)));
        Grade.check(
                most == 0,
                "区域是 1 MB，导出几 MB 的记录时，日志里出现了要占用一整个或更多区域的大对象",
                "每一行 Humongous regions 都从 0 开始",
                "最多的一次有 " + most + " 个区域被大对象占着");
        Grade.equal("没有大对象，但导出没有跑完", "导出完成", run.firstLine());
    }

    @Test
    @DisplayName("用 jvm.options 启动，常驻 60 MB 会话时没有 Full GC，堆上限不超过 256 MB")
    void survivesWithoutFullGc() throws Exception {
        gradeHeapLimit();
        Path log = temp.resolve("serve.log");
        Run run = gradeRun(List.of("@jvm.options", "-Xlog:gc:file=" + log), "serve", 20);
        Grade.check(
                run.output().contains("处理完了"),
                "用 jvm.options 里的参数启动，没有处理完全部请求",
                "正常处理完",
                run.output().isBlank() ? "20 秒内没有任何输出" : run.output());
        long full = gradeRead(log).lines().filter(line -> line.contains("Pause Full")).count();
        Grade.equal("处理请求期间发生了 Full GC", "0 次", full + " 次");
    }

    /** 一次回收的记录。G1、Serial、Parallel 写 Pause，ZGC 写 Garbage Collection 或 Major Collection。 */
    private static final Pattern COLLECTION =
            Pattern.compile("GC\\(\\d+\\) (Pause|\\w+ Collection)");

    @Test
    @DisplayName("jvm.options 让 GC 日志写进 target/gc.log")
    void writesGcLog() throws Exception {
        gradeStarts();
        Path log = gradeProject().resolve("target").resolve("gc.log");
        Files.deleteIfExists(log);
        Run run = gradeRun(List.of("@jvm.options"), "collect", 20);
        Grade.equal("用 jvm.options 里的参数启动，程序没有正常结束", "回收过了", run.firstLine());
        Grade.check(
                Files.exists(log), "程序运行过了，target/gc.log 却不存在", "有这个文件", "没有这个文件");
        Grade.check(
                COLLECTION.matcher(gradeRead(log)).find(),
                "target/gc.log 里没有垃圾回收的记录，看看 -Xlog 后面选的标签是不是 gc",
                "每次回收都有一行，比如 GC(0) Pause Young …",
                gradeRead(log).isBlank() ? "空文件" : gradeRead(log).lines().findFirst().orElse(""));
    }

    @Test
    @DisplayName("用 jvm.options 启动，一条线程内存溢出时，整个进程立刻退出")
    void exitsOnOutOfMemory() throws Exception {
        gradeHeapLimit();
        Run run = gradeRun(List.of("@jvm.options"), "oom", 20);
        Grade.check(
                !run.output().contains("还在运行"),
                "一条工作线程内存溢出之后，进程没有退出，main 线程还在继续",
                "进程以不等于 0 的退出码结束",
                "进程还在运行，请求却已经没人处理");
        Grade.check(
                run.finished() && run.output().contains("OutOfMemoryError") && run.code() != 0,
                "没有看到因为内存溢出而退出",
                "输出里有 OutOfMemoryError，退出码不是 0",
                "退出码 " + run.code() + "，输出：" + run.output());
    }

    record Run(boolean finished, int code, String output) {
        String firstLine() {
            return output.lines().findFirst().orElse("没有任何输出");
        }
    }

    static Path gradeProject() {
        return Path.of(System.getProperty("basedir", System.getProperty("user.dir")));
    }

    static String gradeRead(Path file) throws IOException {
        return Files.exists(file) ? Files.readString(file, StandardCharsets.UTF_8) : "";
    }

    static String gradeLocation(Class<?> type) throws Exception {
        return Path.of(type.getProtectionDomain().getCodeSource().getLocation().toURI()).toString();
    }

    /** 放在学习者的参数前面：他写了就用他的，漏写时由这里兜底，不会用上整台机器的内存。 */
    private static final List<String> LIMITS =
            List.of(
                    "-Xmx256m",
                    "-XX:MaxMetaspaceSize=128m",
                    "-XX:MaxDirectMemorySize=64m",
                    "-XX:ActiveProcessorCount=4");

    /** 放在学习者的参数后面：不提前占满整个堆，内存溢出留下的文件都写进 target，用完就删。 */
    private static final List<String> OVERRIDES =
            List.of(
                    "-XX:-AlwaysPreTouch",
                    "-XX:HeapDumpPath=target/grade-heap.hprof",
                    "-XX:ErrorFile=target/grade-error.log",
                    "-XX:-CreateCoredumpOnCrash",
                    "-Dstdout.encoding=UTF-8");

    /** 行尾的花括号是这个值的来源，ergonomic 表示虚拟机按本机内存算出来的。 */
    private static final Pattern MAX_HEAP =
            Pattern.compile("\\bMaxHeapSize\\s+= (\\d+).*\\{([^}]*)}");

    /** 堆上限（MB），以及它是不是参数里写明的。 */
    record HeapLimit(long megabytes, boolean written) {}

    /** 只启动虚拟机、不运行程序，确认 jvm.options 写得对，返回它定下的堆上限。 */
    static HeapLimit gradeStarts() throws Exception {
        List<String> arguments = new ArrayList<>();
        arguments.add("@jvm.options");
        arguments.addAll(OVERRIDES);
        arguments.addAll(List.of("-XX:+PrintFlagsFinal", "-version"));
        Run run = gradeJava(arguments, 20);
        Matcher heap = MAX_HEAP.matcher(run.output());
        boolean started = run.finished() && run.code() == 0 && heap.find();
        Grade.check(
                started,
                "jvm.options 里的参数有误，Java 进程没有启动",
                "用这份参数能启动",
                started ? "" : gradeReason(run.output()));
        return new HeapLimit(
                Long.parseLong(heap.group(1)) / 1024 / 1024, !heap.group(2).equals("ergonomic"));
    }

    /** 虚拟机启动失败时会打印几行套话，只留下说明原因的。 */
    static String gradeReason(String output) {
        String reason =
                output.lines()
                        .filter(line -> !line.contains("Could not create the Java Virtual Machine"))
                        .filter(line -> !line.contains("A fatal exception has occurred"))
                        .filter(line -> !line.contains("Error occurred during initialization"))
                        .limit(5)
                        .collect(Collectors.joining("\n"));
        return reason.isBlank() ? "没有任何说明" : reason;
    }

    /** 堆上限不合要求就到此为止，不再用它去运行会占内存的程序。 */
    static void gradeHeapLimit() throws Exception {
        HeapLimit limit = gradeStarts();
        Grade.check(
                limit.megabytes() <= 256,
                "jvm.options 定下的堆上限太大。容器总共只有 384 MB，还要留给元空间和线程栈",
                "不超过 256 MB",
                limit.megabytes()
                        + " MB"
                        + (limit.written() ? "" : "，没有写 -Xmx，用的是按本机内存算出来的值"));
    }

    /** 在练习目录里另起一个 Java 进程运行负载，options 是学习者的参数或判题自己定的参数。 */
    static Run gradeRun(List<String> options, String mode, int seconds) throws Exception {
        List<String> arguments = new ArrayList<>(LIMITS);
        arguments.addAll(options);
        arguments.addAll(OVERRIDES);
        arguments.add("-cp");
        arguments.add(
                gradeLocation(Message.class)
                        + System.getProperty("path.separator")
                        + gradeLocation(Load.class));
        arguments.add(Load.class.getName());
        arguments.add(mode);
        return gradeJava(arguments, seconds);
    }

    static Run gradeJava(List<String> arguments, int seconds) throws Exception {
        List<String> command = new ArrayList<>();
        command.add(Path.of(System.getProperty("java.home"), "bin", "java").toString());
        command.addAll(arguments);
        Path output = Files.createTempFile(temp, "output", ".txt");
        ProcessBuilder builder =
                new ProcessBuilder(command)
                        .directory(gradeProject().toFile())
                        .redirectErrorStream(true)
                        .redirectOutput(output.toFile());
        // 这三个环境变量会给每个 Java 进程加参数，还会多打印一行
        builder.environment()
                .keySet()
                .removeAll(List.of("JAVA_TOOL_OPTIONS", "JDK_JAVA_OPTIONS", "_JAVA_OPTIONS"));
        Process process = builder.start();
        try {
            boolean finished = process.waitFor(seconds, TimeUnit.SECONDS);
            process.destroyForcibly().waitFor();
            return new Run(finished, process.exitValue(), gradeRead(output).strip());
        } finally {
            process.destroyForcibly().waitFor();
            Files.deleteIfExists(gradeProject().resolve("target/grade-heap.hprof"));
            Files.deleteIfExists(gradeProject().resolve("target/grade-error.log"));
        }
    }

    /** 在另一个进程里运行的负载。 */
    static class Load {
        static byte[] sink;

        public static void main(String[] args) throws Exception {
            switch (args[0]) {
                case "export" -> export();
                case "serve" -> serve();
                case "collect" -> {
                    System.gc();
                    // 参数里关掉了 System.gc() 时，靠这些小对象触发回收
                    for (int i = 0; i < 600_000; i++) sink = new byte[1000];
                    System.out.println("回收过了");
                }
                default -> outOfMemory();
            }
        }

        /** 每次导出约 2 MB。 */
        static void export() throws IOException {
            List<Message> messages = gradeMessages(6000, "a".repeat(300));
            for (int i = 0; i < 15; i++) {
                TranscriptExporter.export(messages, OutputStream.nullOutputStream());
            }
            // 换一点普通的小对象，保证至少回收过一次
            for (int i = 0; i < 100_000; i++) sink = new byte[1000];
            System.out.println("导出完成");
        }

        /** 常驻约 60 MB 小对象，不断用新会话换掉旧会话。 */
        static void serve() throws Exception {
            int sessions = 7000;
            List<List<Message>> live = new ArrayList<>();
            for (int i = 0; i < sessions; i++) live.add(gradeMessages(100, "你好"));
            // 每 50 个请求歇 1 毫秒：真实的服务大部分时间在等网络，并发标记有时间跟上
            for (int i = 0; i < 30_000; i++) {
                if (i % 50 == 0) Thread.sleep(1);
                live.set(i % sessions, gradeMessages(100, "你好"));
                if (i % 10 == 0) {
                    TranscriptExporter.export(live.get(i % sessions), OutputStream.nullOutputStream());
                }
            }
            System.out.println("处理完了 " + live.size());
        }

        static void outOfMemory() throws InterruptedException {
            Thread worker =
                    new Thread(
                            () -> {
                                List<byte[]> kept = new ArrayList<>();
                                while (true) kept.add(new byte[1024 * 1024]);
                            },
                            "worker");
            worker.start();
            worker.join();
            Thread.sleep(3000);
            System.out.println("还在运行");
            Runtime.getRuntime().halt(0);
        }
    }
}
