package com.mll.lesson;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.TreeMap;
import java.util.function.Function;
import java.util.stream.Collectors;
import java.util.stream.Stream;

public final class LogStats {
    private LogStats() {}

    // region parse
    /** 把一行行文字变成 LogEntry，跳过认不出的行。只搭流水线，不读数据。 */
    public static Stream<LogEntry> parse(Stream<String> lines) {
        return lines.map(LogEntry::parse).flatMap(Optional::stream);
    }
    // endregion parse

    // region calls-by-model
    /** 每个模型的调用次数，按模型名排序。 */
    public static Map<String, Long> callsByModel(Stream<LogEntry> logs) {
        return logs.collect(
                Collectors.groupingBy(
                        LogEntry::model, TreeMap::new, Collectors.counting()));
    }
    // endregion calls-by-model

    // region slow-tools
    /** 耗时超过 thresholdMs 的调用用过哪些工具，不重复，按首次出现的顺序。 */
    public static List<String> slowTools(Stream<LogEntry> logs, long thresholdMs) {
        return logs.filter(log -> log.latencyMs() > thresholdMs)
                .flatMap(log -> log.tools().stream())
                .distinct()
                .toList();
    }
    // endregion slow-tools

    // region latest-by-session
    /** 每个会话的最后一条日志，会话按首次出现的顺序。 */
    public static Map<String, LogEntry> latestBySession(Stream<LogEntry> logs) {
        return logs.collect(
                Collectors.toMap(
                        LogEntry::session,
                        Function.identity(),
                        (older, newer) -> newer,
                        LinkedHashMap::new));
    }
    // endregion latest-by-session

    // region summarize
    /** 读一遍算出次数、错误数和平均耗时，没有日志时都是 0。 */
    public static Summary summarize(Stream<LogEntry> logs) {
        return logs.collect(
                Collectors.teeing(
                        Collectors.filtering(
                                LogEntry::error, Collectors.counting()),
                        Collectors.summarizingLong(LogEntry::latencyMs),
                        (errors, all) ->
                                new Summary(
                                        all.getCount(),
                                        errors,
                                        all.getAverage())));
    }
    // endregion summarize

    // region first-error
    /** 第一条错误日志，找到就停下，不再往后读。 */
    public static Optional<LogEntry> firstError(Stream<LogEntry> logs) {
        return logs.filter(LogEntry::error).findFirst();
    }
    // endregion first-error
}
