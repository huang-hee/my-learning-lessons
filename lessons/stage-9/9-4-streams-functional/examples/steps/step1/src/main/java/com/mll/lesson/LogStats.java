package com.mll.lesson;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.stream.Stream;

public final class LogStats {
    private LogStats() {}

    // region parse
    /** 把一行行文字变成 LogEntry，跳过认不出的行。只搭流水线，不读数据。 */
    public static Stream<LogEntry> parse(Stream<String> lines) {
        return lines.map(LogEntry::parse).flatMap(Optional::stream);
    }
    // endregion parse

    /** 每个模型的调用次数，按模型名排序。 */
    public static Map<String, Long> callsByModel(Stream<LogEntry> logs) {
        return Map.of();
    }

    /** 耗时超过 thresholdMs 的调用用过哪些工具，不重复，按首次出现的顺序。 */
    public static List<String> slowTools(Stream<LogEntry> logs, long thresholdMs) {
        return List.of();
    }

    /** 每个会话的最后一条日志，会话按首次出现的顺序。 */
    public static Map<String, LogEntry> latestBySession(Stream<LogEntry> logs) {
        return Map.of();
    }

    /** 读一遍算出次数、错误数和平均耗时，没有日志时都是 0。 */
    public static Summary summarize(Stream<LogEntry> logs) {
        return new Summary(0, 0, 0);
    }

    /** 第一条错误日志，找到就停下，不再往后读。 */
    public static Optional<LogEntry> firstError(Stream<LogEntry> logs) {
        return Optional.empty();
    }
}
