package com.mll.lesson;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/** 并行执行一批工具调用，每个调用都会得到一个结果，不会因为其中一个失败就全部失败。 */
public final class ToolRunner implements AutoCloseable {
    private final Map<String, Tool> tools;
    private final Limits limits;

    public ToolRunner(Map<String, Tool> tools, Limits limits) {
        this.tools = Map.copyOf(tools);
        this.limits = limits;
    }

    /** 并行执行全部调用，按传入的顺序返回结果。等待时被中断就取消还没做完的。 */
    public List<ToolResult> runAll(List<ToolCall> calls) throws InterruptedException {
        // 现在是一个一个来，还没有并行
        List<ToolResult> results = new ArrayList<>();
        for (ToolCall call : calls) results.add(execute(call));
        return results;
    }

    /** 执行一个工具。 */
    private ToolResult execute(ToolCall call) {
        try {
            String output = tools.get(call.tool()).run(call.args());
            return new ToolResult(call.id(), Status.OK, output);
        } catch (Exception failure) {
            throw new IllegalStateException(failure);
        }
    }

    /** 不再接新的调用，等在途的做完；超过宽限期就中断它们。 */
    @Override
    public void close() {}
}
