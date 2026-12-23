package com.mll.lesson;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.time.Duration;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/** 你自己的测试，在练习目录里用 mvn test 运行。 */
class ToolGatewayTest {
    static final Duration LIMIT = Duration.ofSeconds(2);

    @Test
    void slowToolsRunTogether() throws Exception {
        Tool slow = new Tool("slow", "crm", input -> {
            Thread.sleep(300);
            return input;
        });
        ToolGateway gateway =
                new ToolGateway(List.of(slow), Map.of("crm", 5), LIMIT);
        long begin = System.nanoTime();
        List<ToolResult> results =
                gateway.runAll(
                        List.of(new ToolCall("slow", "a"), new ToolCall("slow", "b")));
        long millis = (System.nanoTime() - begin) / 1_000_000;
        assertEquals("b", results.get(1).text());
        assertTrue(millis < 550, "两个 300 毫秒的工具用了 " + millis + " 毫秒");
    }
}
