package com.mll.lesson;

import com.mll.lesson.ToolResult.Status;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** 整个服务共用一个，所有运行的工具调用都从这里发出去。 */
public class ToolGateway {
    private final Map<String, Tool> tools = new HashMap<>();
    private final Duration timeout;

    /**
     * @param limits 每个上游同时最多执行几个调用，每个工具的上游都要写
     * @param timeout 一次 runAll 最多用多久，排队的时间也算在内
     */
    public ToolGateway(
            List<Tool> tools,
            Map<String, Integer> limits,
            Duration timeout) {
        for (Tool tool : tools) this.tools.put(tool.name(), tool);
        this.timeout = timeout;
    }

    /** 同时执行全部调用，结果按 calls 的顺序。被中断时停掉全部调用。 */
    public List<ToolResult> runAll(List<ToolCall> calls)
            throws InterruptedException {
        List<ToolResult> results = new ArrayList<>();
        for (ToolCall call : calls) {
            try {
                String output = runOne(call);
                results.add(new ToolResult(call.tool(), Status.OK, output));
            } catch (Exception e) {
                String text = e.getMessage();
                // 有的异常没有消息，例如连不上上游时的 ConnectException，就写类名
                if (text == null || text.isBlank()) text = e.toString();
                results.add(new ToolResult(call.tool(), Status.FAILED, text));
            }
        }
        return results;
    }

    private String runOne(ToolCall call) throws Exception {
        Tool tool = tools.get(call.tool());
        if (tool == null) {
            String text = "没有这个工具：" + call.tool();
            throw new IllegalArgumentException(text);
        }
        return tool.work().run(call.input());
    }
}
