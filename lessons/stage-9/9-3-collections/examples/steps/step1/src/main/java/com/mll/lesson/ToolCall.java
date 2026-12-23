package com.mll.lesson;

import java.util.Map;

/** 模型要求执行的一次工具调用。工具名和参数都相同，就算同一次调用。 */
public record ToolCall(String name, Map<String, String> args) {
    public ToolCall {
        args = Map.copyOf(args);
    }
}
