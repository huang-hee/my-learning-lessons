package com.mll.agentcore.tool;

import com.fasterxml.jackson.databind.JsonNode;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.stereotype.Component;

@Component
public class SlowTask implements Tool {

    private static final String SCHEMA = """
            {
              "description": "等待指定秒数后完成，自动执行，可被取消，受 TOOL_TIMEOUT_MS 限制",
              "type": "object",
              "required": ["seconds"],
              "properties": {
                "seconds": { "type": "integer", "minimum": 1, "maximum": 60 }
              },
              "additionalProperties": false
            }
            """;

    @Override
    public String name() {
        return "slow_task";
    }

    @Override
    public String description() {
        return "等待指定秒数后完成";
    }

    @Override
    public String parameters() {
        return SCHEMA;
    }

    @Override
    public boolean needsApproval() {
        return false;
    }

    @Override
    public List<String> invalidFields(JsonNode arguments) {
        List<String> invalid = Arguments.unknownFields(arguments, Set.of("seconds"));
        JsonNode seconds = arguments.get("seconds");
        // JSON Schema 里 5.0 也是 integer，所以按数值判断，不看写法
        if (seconds == null
                || !seconds.isNumber()
                || seconds.doubleValue() != Math.rint(seconds.doubleValue())
                || seconds.doubleValue() < 1
                || seconds.doubleValue() > 60) {
            invalid.add("seconds");
        }
        return invalid;
    }

    /** 超时和取消都会中断这个线程，sleep 立即抛 InterruptedException，不用自己检查。 */
    @Override
    public ToolResult execute(JsonNode arguments, ToolContext context) throws InterruptedException {
        Thread.sleep(Duration.ofSeconds(arguments.get("seconds").intValue()));
        return new ToolResult(Map.of("done", true));
    }
}
