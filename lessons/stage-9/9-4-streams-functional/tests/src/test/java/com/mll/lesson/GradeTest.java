package com.mll.lesson;

import java.util.ArrayList;
import java.util.ConcurrentModificationException;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Spliterator;
import java.util.TreeMap;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Consumer;
import java.util.stream.Stream;
import java.util.stream.StreamSupport;
import mll.lessonkit.Grade;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

class GradeTest {
    @Test
    @DisplayName("parse 跳过认不出的行，其余按原来的顺序转成 LogEntry")
    void parseSkipsBadLines() {
        List<String> lines =
                List.of(
                        "OK s2 gpt 300 -",
                        "",
                        "WARN s1 gpt 300 -",
                        "ERROR s1 claude 4100 search_notes,read_note",
                        "OK s1 claude 很久 -",
                        "OK s1 gemini 20 run_code");
        List<LogEntry> expected =
                List.of(
                        new LogEntry("s2", "gpt", false, 300, List.of()),
                        new LogEntry("s1", "claude", true, 4100, List.of("search_notes", "read_note")),
                        new LogEntry("s1", "gemini", false, 20, List.of("run_code")));
        Grade.equal(
                "6 行里有 3 行认不出，解析的结果不对",
                expected,
                LogStats.parse(lines.stream()).toList());
    }

    @Test
    @DisplayName("parse 只搭流水线：没有终止操作时一行都不读，只要一条时不会读完全部")
    void parseIsLazy() {
        AtomicInteger read = new AtomicInteger();
        Stream<String> lines =
                Stream.iterate(0, i -> i < 1000, i -> i + 1)
                        .peek(i -> read.incrementAndGet())
                        .map(i -> "OK s" + i + " gpt 10 -");
        Stream<LogEntry> logs = LogStats.parse(lines);
        Grade.equal("调用 parse 之后还没有任何终止操作，已经读掉了一些行", "读了 0 行", "读了 " + read.get() + " 行");
        String first = logs.findFirst().map(LogEntry::session).orElse("什么也没有");
        Grade.equal("1000 行都能解析，对 parse 的结果调用 findFirst 没有拿到第一条", "s0", first);
        Grade.check(
                read.get() < 10,
                "只要第一条，parse 却把后面的行也读了",
                "读 1 行就够",
                "读了 " + read.get() + " 行");
    }

    @Test
    @DisplayName("callsByModel 统计每个模型的调用次数，按模型名排序")
    void callsByModelCounts() {
        List<String> models =
                List.of("qwen", "gpt", "claude", "llama", "gemini", "mistral", "glm", "kimi");
        List<LogEntry> logs = new ArrayList<>();
        Map<String, Long> expected = new TreeMap<>();
        for (int i = 0; i < models.size(); i++) {
            expected.put(models.get(i), (long) i + 1);
            for (int n = 0; n <= i; n++) logs.add(gradeLog("s1", models.get(i), n));
        }
        Map<String, Long> actual = LogStats.callsByModel(logs.stream());
        Grade.equal("每个模型的调用次数不对", expected, actual);
        Grade.equal(
                "次数都对，但没有按模型名排序",
                new ArrayList<>(expected.keySet()),
                new ArrayList<>(actual.keySet()));
    }

    @Test
    @DisplayName("slowTools 列出耗时超过阈值的调用用过的工具，不重复，按首次出现的顺序")
    void slowToolsFlattens() {
        List<LogEntry> logs =
                List.of(
                        gradeLog("s1", "gpt", 999, "too_fast"),
                        gradeLog("s1", "gpt", 1000, "exactly_1000"),
                        gradeLog("s1", "gpt", 1001, "write_note", "search_notes"),
                        gradeLog("s2", "gpt", 5000),
                        gradeLog("s3", "gpt", 3000, "search_notes", "run_code", "ask_user"),
                        gradeLog("s4", "gpt", 2000, "read_note", "write_note", "delete_note"));
        Grade.equal(
                "阈值 1000 毫秒，6 条日志里有 4 条超过（正好 1000 的不算），列出的工具不对",
                List.of(
                        "write_note", "search_notes", "run_code", "ask_user", "read_note", "delete_note"),
                LogStats.slowTools(logs.stream(), 1000));
    }

    @Test
    @DisplayName("latestBySession 同一会话有多条时留最后一条，会话按首次出现的顺序")
    void latestBySessionKeepsLast() {
        List<LogEntry> logs = new ArrayList<>();
        List<String> sessions = List.of("s7", "s3", "s9", "s1", "s8", "s2", "s6", "s4");
        for (String session : sessions) logs.add(gradeLog(session, "gpt", 1));
        for (String session : sessions.reversed()) logs.add(gradeLog(session, "claude", 2));
        logs.add(gradeLog("s1", "gemini", 3));
        Map<String, LogEntry> latest =
                Grade.doesNotThrow(
                        "8 个会话都有不止一条日志，执行时抛出了异常",
                        () -> LogStats.latestBySession(logs.stream()));
        Map<String, LogEntry> expected = new LinkedHashMap<>();
        for (String session : sessions) expected.put(session, gradeLog(session, "claude", 2));
        expected.put("s1", gradeLog("s1", "gemini", 3));
        // 只列不一样的会话，8 条日志全写出来看不出差在哪
        Map<String, LogEntry> wrong = new LinkedHashMap<>(latest);
        Map<String, LogEntry> want = new LinkedHashMap<>(expected);
        wrong.entrySet().removeAll(expected.entrySet());
        want.entrySet().removeAll(latest.entrySet());
        Grade.check(
                wrong.isEmpty() && want.isEmpty(),
                "每个会话应当留下最后一条，这些会话不对（调用按模型 gpt、claude、gemini 的先后发生）",
                gradeModels(want),
                gradeModels(wrong));
        Grade.equal(
                "每个会话留下的日志都对，但会话的顺序不是首次出现的顺序",
                sessions,
                new ArrayList<>(latest.keySet()));
    }

    @Test
    @DisplayName("summarize 读一遍就算出次数、错误数和平均耗时，没有日志时都是 0")
    void summarizeOnce() {
        Stream<LogEntry> logs =
                Stream.of(
                        new LogEntry("s1", "gpt", false, 1, List.of()),
                        new LogEntry("s2", "gpt", true, 2, List.of()),
                        new LogEntry("s3", "gpt", true, 4, List.of()),
                        new LogEntry("s4", "gpt", false, 3, List.of()));
        Summary summary =
                Grade.doesNotThrow(
                        "执行 summarize 时抛出了异常。传进来的流只能用一次", () -> LogStats.summarize(logs));
        Grade.equal("4 条日志，耗时 1、2、4、3 毫秒，2 条错误，汇总不对", new Summary(4, 2, 2.5), summary);
        Grade.equal(
                "没有日志时的汇总不对", new Summary(0, 0, 0), LogStats.summarize(Stream.empty()));
    }

    @Test
    @DisplayName("firstError 找到第一条错误就停下，没有错误时返回空的 Optional")
    void firstErrorStops() {
        AtomicInteger read = new AtomicInteger();
        Stream<LogEntry> logs =
                Stream.iterate(0, i -> i < 1000, i -> i + 1)
                        .peek(i -> read.incrementAndGet())
                        .map(i -> new LogEntry("s" + i, "gpt", i >= 3, i, List.of()));
        Grade.equal(
                "1000 条日志，从 s3 开始都是错误，找到的不是第一条",
                "s3",
                LogStats.firstError(logs).map(LogEntry::session).orElse("空的 Optional"));
        Grade.check(
                read.get() < 10,
                "第 4 条就是错误，firstError 却还在往后读",
                "读 4 条就停",
                "读了 " + read.get() + " 条");
        Grade.equal(
                "两条日志都没有出错，应当返回空的 Optional",
                "空的 Optional",
                LogStats.firstError(Stream.of(gradeLog("s1", "gpt", 1), gradeLog("s2", "gpt", 1)))
                        .map(LogEntry::session)
                        .orElse("空的 Optional"));
    }

    @Test
    @DisplayName("传入并行流、日志很多时，每个统计的结果和顺序流一样")
    void parallelIsSafe() {
        List<LogEntry> logs = new ArrayList<>();
        Map<String, Long> calls = new TreeMap<>();
        Map<String, LogEntry> latest = new LinkedHashMap<>();
        LinkedHashSet<String> tools = new LinkedHashSet<>();
        long errors = 0;
        long totalMs = 0;
        for (int i = 0; i < 200_000; i++) {
            boolean error = i % 5 == 4;
            List<String> used = List.of("tool-" + (i * 7L) % 1000);
            LogEntry log =
                    new LogEntry("s" + (i * 31L) % 5000, "m" + i % 9, error, i % 101, used);
            logs.add(log);
            calls.merge(log.model(), 1L, Long::sum);
            latest.put(log.session(), log);
            if (log.latencyMs() > 50) tools.addAll(used);
            if (error) errors++;
            totalMs += log.latencyMs();
        }
        double averageMs = (double) totalMs / logs.size();
        for (int round = 0; round < 5; round++) {
            Map<String, Long> gotCalls =
                    gradeParallel("callsByModel", () -> LogStats.callsByModel(gradeOverlapping(logs)));
            Grade.equal("20 万条日志、并行流，callsByModel 数错了", calls, gotCalls);

            List<String> gotTools =
                    gradeParallel("slowTools", () -> LogStats.slowTools(gradeOverlapping(logs), 50));
            Grade.check(
                    gotTools.equals(new ArrayList<>(tools)),
                    "20 万条日志、并行流，slowTools 的结果和顺序流不一样",
                    "1000 个工具，按首次出现的顺序",
                    gotTools.size() + " 个" + (gotTools.size() == 1000 ? "，顺序不对" : ""));

            Map<String, LogEntry> gotLatest =
                    gradeParallel("latestBySession", () -> LogStats.latestBySession(gradeOverlapping(logs)));
            Grade.check(
                    gotLatest.equals(latest),
                    "20 万条日志、并行流，latestBySession 的结果和顺序流不一样",
                    "5000 个会话各自的最后一条",
                    gotLatest.size() + " 个会话" + (gotLatest.size() == 5000 ? "，有的不是最后一条" : ""));

            Summary summary =
                    gradeParallel("summarize", () -> LogStats.summarize(gradeOverlapping(logs)));
            Grade.equal("20 万条日志、并行流，summarize 的次数不对", 200_000L, summary.calls());
            Grade.equal("20 万条日志、并行流，summarize 的错误数不对", errors, summary.errors());
            Grade.check(
                    Math.abs(summary.averageMs() - averageMs) < 1e-6,
                    "20 万条日志、并行流，summarize 的平均耗时不对：是不是在流里累加到了外面的变量，或者合并两段结果时漏了耗时",
                    averageMs,
                    summary.averageMs());

            Optional<LogEntry> first =
                    gradeParallel("firstError", () -> LogStats.firstError(gradeFrontLast(logs)));
            Grade.equal(
                    "20 万条日志、并行流，第 5 条起才有错误，firstError 找到的不是第一条错误",
                    "第 5 条日志",
                    first.map(log -> gradePosition(logs.indexOf(log))).orElse("空的 Optional"));
        }
    }

    private static String gradePosition(int index) {
        return index < 0 ? "一条不在传入的日志里的 LogEntry" : "第 " + (index + 1) + " 条日志";
    }

    private static <T> T gradeParallel(String method, Callable<T> call) {
        return Grade.doesNotThrow(
                "20 万条日志、并行流，" + method + " 抛出了异常",
                () -> {
                    try {
                        return call.call();
                    } catch (ArrayIndexOutOfBoundsException
                            | ClassCastException
                            | ConcurrentModificationException
                            | NullPointerException broken) {
                        throw Grade.failure(
                                "20 万条日志、并行流，"
                                        + method
                                        + " 抛出了异常。在流里改外面的集合时，几个线程同时改，常常这样",
                                "不抛出异常",
                                broken);
                    }
                });
    }

    /** 并行流，并且保证至少有两个线程同时在处理：先到的一段停下来等第二段开始。 */
    private static Stream<LogEntry> gradeOverlapping(List<LogEntry> logs) {
        CountDownLatch started = new CountDownLatch(2);
        Runnable enter =
                () -> {
                    started.countDown();
                    gradeAwait(started);
                };
        return StreamSupport.stream(
                new GradeSplit(logs.spliterator(), enter, enter, () -> {}, true, false), true);
    }

    /** 并行流，并且保证最前面的一段最后处理：后面的段先遇到错误，前面的才开始。 */
    private static Stream<LogEntry> gradeFrontLast(List<LogEntry> logs) {
        CountDownLatch found = new CountDownLatch(1);
        Runnable enterFront =
                () -> {
                    gradeAwait(found);
                    gradeSleep(20);
                };
        return StreamSupport.stream(
                new GradeSplit(logs.spliterator(), enterFront, () -> {}, found::countDown, true, false),
                true);
    }

    /** 最多等 2 秒，等不到也继续。 */
    private static void gradeAwait(CountDownLatch latch) {
        try {
            latch.await(2, TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    private static void gradeSleep(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    /** 拆分方式和原来的列表一样，只在每一段开始前插入一个动作；没有拆开过就是顺序处理，什么都不插。 */
    private static final class GradeSplit implements Spliterator<LogEntry> {
        private final Spliterator<LogEntry> source;
        private final Runnable enterFront;
        private final Runnable enterRest;
        private final Runnable onError;
        private boolean front;
        private boolean split;
        private boolean entered;

        GradeSplit(
                Spliterator<LogEntry> source,
                Runnable enterFront,
                Runnable enterRest,
                Runnable onError,
                boolean front,
                boolean split) {
            this.source = source;
            this.enterFront = enterFront;
            this.enterRest = enterRest;
            this.onError = onError;
            this.front = front;
            this.split = split;
        }

        private void enter() {
            if (entered || !split) return;
            entered = true;
            (front ? enterFront : enterRest).run();
        }

        private Consumer<LogEntry> watch(Consumer<? super LogEntry> action) {
            return log -> {
                action.accept(log);
                if (log.error()) onError.run();
            };
        }

        @Override
        public boolean tryAdvance(Consumer<? super LogEntry> action) {
            enter();
            return source.tryAdvance(watch(action));
        }

        @Override
        public void forEachRemaining(Consumer<? super LogEntry> action) {
            enter();
            source.forEachRemaining(watch(action));
        }

        @Override
        public Spliterator<LogEntry> trySplit() {
            Spliterator<LogEntry> first = source.trySplit();
            if (first == null) return null;
            GradeSplit half = new GradeSplit(first, enterFront, enterRest, onError, front, true);
            front = false;
            split = true;
            return half;
        }

        @Override
        public long estimateSize() {
            return source.estimateSize();
        }

        @Override
        public int characteristics() {
            return source.characteristics();
        }
    }

    private static Map<String, String> gradeModels(Map<String, LogEntry> logs) {
        Map<String, String> models = new LinkedHashMap<>();
        logs.forEach((session, log) -> models.put(session, log == null ? "null" : log.model()));
        return models;
    }

    private static LogEntry gradeLog(String session, String model, long ms, String... tools) {
        return new LogEntry(session, model, false, ms, List.of(tools));
    }
}
