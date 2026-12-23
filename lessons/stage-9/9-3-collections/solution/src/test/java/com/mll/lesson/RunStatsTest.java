package com.mll.lesson;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

import java.util.HashMap;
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

    // region test-top
    @Test
    void topModelsBreaksTiesByName() {
        Map<String, Long> tokens = Map.of("gpt", 5L, "claude", 5L, "gemini", 9L);
        assertEquals(List.of("gemini", "claude"), RunStats.topModels(tokens, 2));
        assertEquals(3, RunStats.topModels(tokens, 100).size());
    }
    // endregion test-top

    // region test-remove
    @Test
    void removeFinishedDeletesInPlace() {
        Map<String, RunStatus> runs = new HashMap<>();
        for (int i = 0; i < 10; i++) {
            runs.put("r" + i, i % 2 == 0 ? RunStatus.FAILED : RunStatus.RUNNING);
        }
        assertEquals(5, RunStats.removeFinished(runs));
        assertEquals(5, runs.size());
    }
    // endregion test-remove

    // region test-cache
    @Test
    void cacheEvictsLeastRecentlyUsed() {
        SessionCache cache = new SessionCache(2);
        cache.put(new Session("s1", "一"));
        cache.put(new Session("s2", "二"));
        cache.get("s1");
        cache.put(new Session("s3", "三"));
        assertNull(cache.get("s2"));
        assertEquals(List.of("s1", "s3"), cache.ids());
    }
    // endregion test-cache
}
