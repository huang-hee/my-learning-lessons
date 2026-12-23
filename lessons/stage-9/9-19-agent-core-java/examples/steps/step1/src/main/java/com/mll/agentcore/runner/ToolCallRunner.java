package com.mll.agentcore.runner;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.mll.agentcore.Todo;
import com.mll.agentcore.config.Settings;
import com.mll.agentcore.domain.Decision;
import com.mll.agentcore.domain.Ids;
import com.mll.agentcore.domain.Run;
import com.mll.agentcore.domain.RunError;
import com.mll.agentcore.domain.RunOutcome;
import com.mll.agentcore.domain.Texts;
import com.mll.agentcore.events.RunEvents;
import com.mll.agentcore.llm.ModelReply.ModelToolCall;
import com.mll.agentcore.runner.ActiveRuns.ActiveRun;
import com.mll.agentcore.runner.ActiveRuns.ApprovalDecided;
import com.mll.agentcore.store.Json;
import com.mll.agentcore.tool.Tool.ToolContext;
import com.mll.agentcore.tool.Tool.ToolResult;
import com.mll.agentcore.tool.Tool;
import com.mll.agentcore.tool.ToolException;
import com.mll.agentcore.tool.ToolRegistry;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeoutException;
import org.springframework.stereotype.Component;

/** 处理模型要求的一个工具调用：登记 → 检查 → 需要时等用户确认 → 执行 → 记录结果。 */
@Component
public class ToolCallRunner {

    private final ToolRegistry tools;
    private final RunJournal journal;
    private final RunEvents events;
    private final Json json;
    private final Settings settings;

    public ToolCallRunner(
            ToolRegistry tools, RunJournal journal, RunEvents events, Json json, Settings settings) {
        this.tools = tools;
        this.journal = journal;
        this.events = events;
        this.json = json;
        this.settings = settings;
    }

    // region 处理一个工具调用
    /**
     * 返回交给模型的工具结果；空表示任务已经结束，执行器不再继续。
     * 除了超时，所有失败都作为工具结果交给模型，任务继续。
     */
    public Optional<String> run(ActiveRun active, Run run, ModelToolCall call) throws Exception {
        // TODO 第 5 步：登记（journal.requested）→ 参数是不是 JSON 对象 → 有没有这个工具 → 参数是否合法 →
        // 需要时 waitForDecision → execute。失败用下面的 fail 记录，任务继续。
        throw Todo.unfinished(5, "ToolCallRunner.run");
    }
    // endregion 处理一个工具调用

    // region 等待确认
    /**
     * 任务进入 waiting_approval，然后一直阻塞到用户决定，或者被取消（抛 InterruptedException）。
     *
     * <p>先登记、再提交：事务一提交，另一个线程里的批准请求马上就能通过检查。
     * 反过来写的话，决定可能在登记之前就送到，这里会永远等下去。
     */
    private Optional<ApprovalDecided> waitForDecision(
            ActiveRun active, Run run, String callId, String name, JsonNode arguments)
            throws Exception {
        // TODO 第 5 步：登记要等的决定（active.expectApproval）、写 waiting_approval（journal.waiting）、等决定。注意前两件事的顺序。
        throw Todo.unfinished(5, "ToolCallRunner.waitForDecision");
    }
    // endregion 等待确认

    // region 执行工具
    private Optional<String> execute(Run run, String callId, Tool tool, JsonNode arguments)
            throws Exception {
        // TODO 第 5 步：用 Deadline.callWithin 执行工具。ToolException 是 tool_error，任务继续；
        // 超时是 tool_timeout，记录之后任务也失败，返回空。
        throw Todo.unfinished(5, "ToolCallRunner.execute");
    }
    // endregion 执行工具

    private Optional<String> fail(
            Run run, String callId, String name, String code, String message) {
        return journal.failed(run, callId, name, new RunError(code, message));
    }

    /** 参数必须是 JSON 对象，字符串里也不能有落单的代理项，否则返回 null。 */
    private JsonNode parseArguments(String raw) {
        try {
            JsonNode node = json.parse(raw);
            return node.isObject() && Texts.wellFormed(node) ? node : null;
        } catch (JsonProcessingException e) {
            return null;
        }
    }
}
