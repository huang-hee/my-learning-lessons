package com.mll.lesson;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;

/** 配置和 AgentAppTest 相同，两个测试类共用一个启动好的容器。 */
@SpringBootTest(properties = "notes.file=target/test-notes.txt")
class AuditTest {
    @Autowired AgentRunner runner;
    @Autowired AuditLog audit;

    @Test
    void everyCallIsAudited() {
        int before = audit.entries().size();
        ToolCall call = new ToolCall("search_notes", "x");
        runner.run(List.of(call, call, call));
        assertEquals(before + 3, audit.entries().size());
    }
}
