package com.mll.lesson;

import java.util.List;

/** 执行一次运行：依次调用模型要求的工具，返回这次运行的记录。 */
public class AgentRunner {
    private final ToolService tools;
    private final UsageCounter usage;
    private final RunLog log;

    public AgentRunner(ToolService tools, UsageCounter usage, RunLog log) {
        this.tools = tools;
        this.usage = usage;
        this.log = log;
    }

    public List<String> run(List<ToolCall> calls) {
        List<String> results = tools.callAll(calls);
        for (int i = 0; i < calls.size(); i++) {
            usage.increment();
            log.add(calls.get(i).tool() + "：" + results.get(i));
        }
        return log.lines();
    }
}
