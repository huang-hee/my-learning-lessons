package com.mll.lesson;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;
import java.util.Map;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;

/** 你自己的测试，在练习目录运行 mvn -q test。判题用的是另一份测试。 */
class LogStatsTest {
    /** 每条测试都重新取一次：流只能用一次。 */
    private static Stream<LogEntry> logs() {
        return Stream.of(
                new LogEntry("s1", "gpt", false, 100, List.of("read_note")),
                new LogEntry("s2", "claude", true, 900, List.of("run_code", "read_note")),
                new LogEntry("s1", "gpt", false, 800, List.of("read_note")));
    }

    @Test
    void parseSkipsBadLines() {
        Stream<String> lines = Stream.of("OK s1 gpt 100 -", "写坏的一行", "ERROR s2 claude 9 run_code");
        List<LogEntry> parsed = LogStats.parse(lines).toList();
        assertEquals(2, parsed.size());
        assertEquals("s2", parsed.get(1).session());
    }

    // region test-group
    @Test
    void groupsAndFlattens() {
        assertEquals(Map.of("gpt", 2L, "claude", 1L), LogStats.callsByModel(logs()));
        assertEquals(List.of("run_code", "read_note"), LogStats.slowTools(logs(), 500));
    }
    // endregion test-group

    // region test-merge
    @Test
    void keepsLatestAndSummarizes() {
        assertEquals(800, LogStats.latestBySession(logs()).get("s1").latencyMs());
        assertEquals(new Summary(3, 1, 600.0), LogStats.summarize(logs()));
        assertEquals(new Summary(0, 0, 0.0), LogStats.summarize(Stream.empty()));
    }
    // endregion test-merge

    // region test-first-error
    @Test
    void findsFirstError() {
        assertEquals("s2", LogStats.firstError(logs()).orElseThrow().session());
        assertTrue(LogStats.firstError(Stream.empty()).isEmpty());
    }
    // endregion test-first-error
}
