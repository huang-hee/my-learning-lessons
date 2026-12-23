package com.mll.lesson;

import java.util.stream.Stream;

public final class App {
    private App() {}

    private static final String LOG =
            """
            OK s1 claude 1200 search_notes,read_note
            OK s2 gpt 300 -
            这一行写坏了
            ERROR s1 claude 4100 search_notes
            OK s3 gemini 2600 run_code,read_note
            OK s2 gpt 500 read_note
            """;

    /** 每次都重新打开：流只能用一次。 */
    private static Stream<LogEntry> logs() {
        return LogStats.parse(LOG.lines());
    }

    public static void main(String[] args) {
        System.out.println("各模型的调用次数：" + LogStats.callsByModel(logs()));
        System.out.println("超过 2 秒的调用用过：" + LogStats.slowTools(logs(), 2000));
        System.out.println("每个会话最后一次调用：");
        LogStats.latestBySession(logs())
                .forEach(
                        (session, log) ->
                                System.out.println(
                                        "  " + session + " " + log.model() + " " + log.latencyMs() + "ms"));
        System.out.println("汇总：" + LogStats.summarize(logs()));
        System.out.println(
                "第一条错误："
                        + LogStats.firstError(logs())
                                .map(log -> log.session() + " " + log.latencyMs() + "ms")
                                .orElse("没有"));
    }
}
