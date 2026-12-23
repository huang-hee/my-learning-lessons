package com.mll.lesson;

import java.util.List;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Component;

/** 执行一次运行：依次调用模型要求的工具，返回这次运行的记录。 */
// region runner
@Component
public class AgentRunner {
    private final ToolService tools;
    private final UsageCounter usage;
    private final ObjectProvider<RunLog> logs;

    public AgentRunner(
            ToolService tools,
            UsageCounter usage,
            ObjectProvider<RunLog> logs) {
        this.tools = tools;
        this.usage = usage;
        this.logs = logs;
    }

    public List<String> run(List<ToolCall> calls) {
        RunLog log = logs.getObject();
        List<String> results = tools.callAll(calls);
        for (int i = 0; i < calls.size(); i++) {
            usage.increment();
            log.add(calls.get(i).tool() + "：" + results.get(i));
        }
        return log.lines();
    }
}
// endregion runner
