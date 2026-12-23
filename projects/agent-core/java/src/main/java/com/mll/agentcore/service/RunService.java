package com.mll.agentcore.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.mll.agentcore.domain.EventData;
import com.mll.agentcore.domain.Ids;
import com.mll.agentcore.domain.Message;
import com.mll.agentcore.domain.Run;
import com.mll.agentcore.domain.RunOutcome;
import com.mll.agentcore.domain.RunStatus;
import com.mll.agentcore.domain.Timestamps;
import com.mll.agentcore.domain.ToolCall;
import com.mll.agentcore.events.RunEvents;
import com.mll.agentcore.runner.ActiveRuns;
import com.mll.agentcore.runner.RunExecutor;
import com.mll.agentcore.store.Json;
import com.mll.agentcore.store.MessageStore;
import com.mll.agentcore.store.RunStore;
import com.mll.agentcore.store.SessionStore;
import com.mll.agentcore.store.ToolCallStore;
import com.mll.agentcore.tool.ToolRegistry;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 调用方能对任务做的三件事：发起、取消、确认工具调用。
 *
 * <p>每个方法是一个事务，检查和写入之间不会插进别的写入。
 * 要让执行器做的事用 publishEvent 发布，提交成功之后才会送到；回滚了就不会送到。
 */
@Service
public class RunService {

    private final SessionStore sessions;
    private final RunStore runs;
    private final MessageStore messages;
    private final ToolCallStore toolCalls;
    private final RunEvents events;
    private final ToolRegistry tools;
    private final Json json;
    private final ApplicationEventPublisher publisher;

    public RunService(
            SessionStore sessions,
            RunStore runs,
            MessageStore messages,
            ToolCallStore toolCalls,
            RunEvents events,
            ToolRegistry tools,
            Json json,
            ApplicationEventPublisher publisher) {
        this.sessions = sessions;
        this.runs = runs;
        this.messages = messages;
        this.toolCalls = toolCalls;
        this.events = events;
        this.tools = tools;
        this.json = json;
        this.publisher = publisher;
    }

    /** created 为 false 表示同一个幂等键已经创建过，run 是那个任务的当前状态。 */
    public record CreateRunResult(Run run, boolean created) {}

    // region 发起任务
    /** 按规格的顺序：幂等键 → 会话归属 → 会话是否空闲，全部通过才创建。 */
    @Transactional
    public CreateRunResult create(String owner, CreateRunRequest request) {
        Optional<Run> replay = findReplay(owner, request);
        if (replay.isPresent()) {
            return new CreateRunResult(replay.get(), false);
        }

        String now = Timestamps.now();
        String sessionId = request.sessionId();
        if (sessionId == null) {
            sessionId = Ids.next("ses");
            sessions.insert(sessionId, owner, now);
        } else if (!sessions.exists(sessionId, owner)) {
            throw ApiException.notFound("会话");
        } else if (runs.hasUnfinished(sessionId)) {
            throw ApiException.conflict("session_busy", "这个会话还有未结束的任务");
        }

        String runId = Ids.next("run");
        runs.insert(runId, owner, sessionId, request.input(), request.idempotencyKey(),
                request.hash(), now);
        messages.insert(sessionId, new Message(
                Ids.next("msg"), runId, "user", request.input(), null, null, now));
        publisher.publishEvent(new RunExecutor.RunCreated(runId));
        // 返回创建那一刻的样子；执行器要等这个事务提交后才开始
        return new CreateRunResult(runs.get(runId), true);
    }
    // endregion 发起任务

    // region 幂等键
    private Optional<Run> findReplay(String owner, CreateRunRequest request) {
        if (request.idempotencyKey() == null) {
            return Optional.empty();
        }
        Optional<Run> existing = runs.findByIdempotencyKey(owner, request.idempotencyKey());
        if (existing.isPresent() && !existing.get().requestHash().equals(request.hash())) {
            throw ApiException.conflict(
                    "idempotency_conflict", "这个 Idempotency-Key 已经用于内容不同的请求");
        }
        return existing;
    }
    // endregion 幂等键

    // region 取消任务
    /**
     * 先写终态，提交后再叫停执行线程。终态写成功的那一刻任务就算取消了，
     * 执行线程之后想写的任何事件都会被 RunEvents 拒绝，不用等它真的停下。
     * 已结束的任务什么都不变，所以重复取消是安全的。
     */
    @Transactional
    public Run cancel(String owner, String runId) {
        runs.find(runId, owner).orElseThrow(() -> ApiException.notFound("任务"));
        if (events.finish(runId, new RunOutcome.Cancelled())) {
            publisher.publishEvent(new ActiveRuns.RunCancelled(runId));
        }
        return runs.get(runId);
    }
    // endregion 取消任务

    /** 任务和工具调用都存在、且属于调用方，否则 404。 */
    @Transactional
    public ToolCall requireToolCall(String owner, String runId, String callId) {
        return runs.find(runId, owner)
                .flatMap(run -> toolCalls.find(runId, callId))
                .orElseThrow(() -> ApiException.notFound("工具调用"));
    }

    // region 确认工具调用
    /** 按规格的顺序：是否存在 → 是否已有决定 → 是否正在等它 → 参数是否合法 → 记录决定。 */
    @Transactional
    public Run approve(String owner, String runId, String callId, ApprovalRequest request) {
        ToolCall call = requireToolCall(owner, runId, callId);
        if (call.decision() == request.decision()) {
            // 客户端超时重试会重复提交，同样的决定直接返回成功
            return runs.get(runId);
        }
        if (call.decision() != null) {
            throw ApiException.conflict("approval_conflict",
                    "这个调用已经是 " + call.decision().value() + "，不能更改");
        }
        // 任务结束时调用会一并收尾，所以只看调用的状态就够了
        if (!call.status().equals("waiting_approval")) {
            throw ApiException.conflict(
                    "run_not_waiting_approval", "任务没有在等待这个工具调用的确认");
        }

        JsonNode arguments = json.read(call.arguments(), JsonNode.class);
        if (request.replacement() != null) {
            arguments = request.replacement();
            checkArguments(call.name(), arguments);
        }

        String now = Timestamps.now();
        toolCalls.recordDecision(callId, request.decision(), json.write(arguments), now);
        runs.changeStatus(runId, RunStatus.WAITING_APPROVAL, RunStatus.RUNNING, now);
        events.append(runId,
                new EventData.ToolApprovalResolved(callId, request.decision(), arguments));
        publisher.publishEvent(
                new ActiveRuns.ApprovalDecided(runId, callId, request.decision(), arguments));
        return runs.get(runId);
    }
    // endregion 确认工具调用

    private void checkArguments(String toolName, JsonNode arguments) {
        List<String> invalid = tools.find(toolName).orElseThrow().invalidFields(arguments);
        if (!invalid.isEmpty()) {
            throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "invalid_tool_arguments",
                    "参数不合法：" + String.join("、", invalid), Map.of("fields", invalid));
        }
    }
}
