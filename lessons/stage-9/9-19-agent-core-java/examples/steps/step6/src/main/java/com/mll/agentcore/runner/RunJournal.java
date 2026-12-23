package com.mll.agentcore.runner;

import com.fasterxml.jackson.databind.JsonNode;
import com.mll.agentcore.domain.EventData;
import com.mll.agentcore.domain.Ids;
import com.mll.agentcore.domain.Message;
import com.mll.agentcore.domain.Run;
import com.mll.agentcore.domain.RunError;
import com.mll.agentcore.domain.RunStatus;
import com.mll.agentcore.domain.Timestamps;
import com.mll.agentcore.events.RunEvents;
import com.mll.agentcore.store.Json;
import com.mll.agentcore.store.MessageStore;
import com.mll.agentcore.store.RunStore;
import com.mll.agentcore.store.ToolCallStore;
import com.mll.agentcore.tool.Tool.ToolResult;
import java.util.Map;
import java.util.Optional;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/**
 * 执行器写库的地方。一个方法就是一个事务：里面的几次写入要么都在，要么都不在。
 *
 * <p>单独成一个 Bean 有两个原因：执行一个任务可能要几分钟，执行器自己不能标 @Transactional，
 * 否则唯一的数据库连接一直被它占着；而在同一个类里调用自己的 @Transactional 方法不经过代理，
 * 事务不会生效。
 */
@Component
public class RunJournal {

    private final RunEvents events;
    private final RunStore runs;
    private final ToolCallStore toolCalls;
    private final MessageStore messages;
    private final Json json;

    public RunJournal(
            RunEvents events,
            RunStore runs,
            ToolCallStore toolCalls,
            MessageStore messages,
            Json json) {
        this.events = events;
        this.runs = runs;
        this.toolCalls = toolCalls;
        this.messages = messages;
        this.json = json;
    }

    /** 登记一个工具调用。参数不是合法的 JSON 对象时 parsed 为 null。 */
    @Transactional
    public boolean requested(Run run, String callId, String name, String raw, JsonNode parsed) {
        if (!events.append(run.id(), new EventData.ToolRequested(
                callId, name, parsed, parsed == null ? raw : null))) {
            return false;
        }
        toolCalls.insert(callId, run.id(), name, raw, Timestamps.now());
        return true;
    }

    /** 任务进入 waiting_approval。 */
    @Transactional
    public boolean waiting(Run run, String callId, String name, JsonNode arguments) {
        if (!events.append(run.id(), new EventData.ToolApprovalRequired(callId, name, arguments))) {
            return false;
        }
        String now = Timestamps.now();
        toolCalls.markWaiting(callId, now);
        runs.changeStatus(run.id(), RunStatus.RUNNING, RunStatus.WAITING_APPROVAL, now);
        return true;
    }

    // region 记录工具结果
    /**
     * 工具执行成功。四样东西在同一个事务里：tool.completed 事件、工具自己的写入（如笔记）、
     * 调用的状态、交给模型的 tool 消息。任务已经结束时一样都不写，返回空。
     */
    @Transactional
    public Optional<String> completed(Run run, String callId, String name, ToolResult result) {
        if (!events.append(run.id(), new EventData.ToolCompleted(callId, result.value()))) {
            return Optional.empty();
        }
        result.persist().run();
        return Optional.of(saveResult(run, callId, name, true, json.write(result.value())));
    }

    /** 工具没有执行成功。错误同样作为工具结果交给模型，由它决定下一步。 */
    @Transactional
    public Optional<String> failed(Run run, String callId, String name, RunError error) {
        if (!events.append(run.id(), new EventData.ToolFailed(callId, error))) {
            return Optional.empty();
        }
        return Optional.of(
                saveResult(run, callId, name, false, json.write(Map.of("error", error))));
    }
    // endregion 记录工具结果

    private String saveResult(
            Run run, String callId, String name, boolean succeeded, String content) {
        String now = Timestamps.now();
        toolCalls.recordResult(callId, succeeded, content, now);
        messages.insert(run.sessionId(), new Message(
                Ids.next("msg"), run.id(), "tool", content, callId, name, now));
        return content;
    }

    /** 模型的一段文字输出完了：写入 message.completed，并存为会话里的一条 assistant 消息。 */
    @Transactional
    public void replied(Run run, String messageId, String content) {
        if (events.append(run.id(), new EventData.MessageCompleted(messageId, content))) {
            messages.insert(run.sessionId(), new Message(
                    messageId, run.id(), "assistant", content, null, null, Timestamps.now()));
        }
    }
}
