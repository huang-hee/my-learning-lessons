package com.mll.lesson;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/** 你自己的测试，在练习目录运行 mvn -q test。判题用的是另一份测试。 */
class RunStatsTest {
    @Test
    void uniqueCallsKeepsFirstOrder() {
        ToolCall search = new ToolCall("search_notes", Map.of("query", "a"));
        ToolCall read = new ToolCall("read_note", Map.of("id", "n1"));
        assertEquals(List.of(search, read), RunStats.uniqueCalls(List.of(search, read, search)));
    }
}
