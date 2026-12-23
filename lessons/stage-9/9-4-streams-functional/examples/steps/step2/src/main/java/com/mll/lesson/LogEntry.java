package com.mll.lesson;

import java.util.List;
import java.util.Optional;

/** 一次模型调用的日志。 */
public record LogEntry(
        String session,
        String model,
        boolean error,
        long latencyMs,
        List<String> tools) {

    /**
     * 解析一行，格式是「OK 或 ERROR、会话、模型、耗时毫秒、工具」。
     * 工具用逗号隔开，没有写 -。
     * 认不出的行返回空的 Optional。
     */
    public static Optional<LogEntry> parse(String line) {
        String[] parts = line.strip().split("\\s+");
        if (parts.length != 5) return Optional.empty();
        if (!List.of("OK", "ERROR").contains(parts[0])) return Optional.empty();
        if (!parts[3].matches("\\d{1,9}")) return Optional.empty();
        List<String> tools =
                parts[4].equals("-") ? List.of() : List.of(parts[4].split(","));
        return Optional.of(
                new LogEntry(
                        parts[1],
                        parts[2],
                        parts[0].equals("ERROR"),
                        Long.parseLong(parts[3]),
                        tools));
    }
}
