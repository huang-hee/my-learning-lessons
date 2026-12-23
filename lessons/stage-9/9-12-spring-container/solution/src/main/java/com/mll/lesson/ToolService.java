package com.mll.lesson;

import org.springframework.stereotype.Component;

/** 执行一次工具调用。 */
// region service
@Component
public class ToolService {
    private final ToolRegistry registry;

    public ToolService(ToolRegistry registry) {
        this.registry = registry;
    }

    @Audited
    public String call(ToolCall call) {
        return registry.find(call.tool()).run(call.input());
    }
}
// endregion service
