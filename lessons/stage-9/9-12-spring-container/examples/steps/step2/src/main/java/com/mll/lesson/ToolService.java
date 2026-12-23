package com.mll.lesson;

import java.util.ArrayList;
import java.util.List;

/** 执行工具调用。 */
public class ToolService {
    private final ToolRegistry registry;

    public ToolService(ToolRegistry registry) {
        this.registry = registry;
    }

    public String call(ToolCall call) {
        return registry.find(call.tool()).run(call.input());
    }

    public List<String> callAll(List<ToolCall> calls) {
        List<String> results = new ArrayList<>();
        for (ToolCall call : calls) results.add(call(call));
        return results;
    }
}
