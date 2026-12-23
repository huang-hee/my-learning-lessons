package com.mll.lesson;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;

/** 启动真正的容器来测。 */
@SpringBootTest(properties = "notes.file=target/test-notes.txt")
class AgentAppTest {
    @Autowired AgentRunner runner;

    @Test
    void everyRunHasItsOwnLog() {
        List<ToolCall> calls = List.of(new ToolCall("search_notes", "x"));
        assertEquals(1, runner.run(calls).size());
        assertEquals(1, runner.run(calls).size());
    }
}
