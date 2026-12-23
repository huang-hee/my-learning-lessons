package com.mll.agentcore.domain;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.databind.JsonNode;

/** 11 种事件，一种一个 record：字段写错、漏写，编译时就能发现。 */
public sealed interface EventData {

    // region 事件的载荷
    record RunStarted() implements EventData {}

    record MessageDelta(String messageId, String delta) implements EventData {}

    record MessageCompleted(String messageId, String content) implements EventData {}

    /** 参数不是合法的 JSON 对象时 arguments 为 null，rawArguments 是原文；合法时没有 rawArguments。 */
    record ToolRequested(
            String callId,
            String name,
            JsonNode arguments,
            @JsonInclude(JsonInclude.Include.NON_NULL) String rawArguments)
            implements EventData {}

    record ToolApprovalRequired(String callId, String name, JsonNode arguments)
            implements EventData {}

    record ToolApprovalResolved(String callId, Decision decision, JsonNode arguments)
            implements EventData {}

    record ToolCompleted(String callId, Object result) implements EventData {}

    record ToolFailed(String callId, RunError error) implements EventData {}

    record RunCompleted(String output, @JsonInclude(JsonInclude.Include.NON_NULL) Boolean truncated)
            implements EventData {}

    record RunFailed(RunError error) implements EventData {}

    record RunCancelled() implements EventData {}
    // endregion 事件的载荷

    default String type() {
        return switch (this) {
            case RunStarted e -> "run.started";
            case MessageDelta e -> "message.delta";
            case MessageCompleted e -> "message.completed";
            case ToolRequested e -> "tool.requested";
            case ToolApprovalRequired e -> "tool.approval_required";
            case ToolApprovalResolved e -> "tool.approval_resolved";
            case ToolCompleted e -> "tool.completed";
            case ToolFailed e -> "tool.failed";
            case RunCompleted e -> "run.completed";
            case RunFailed e -> "run.failed";
            case RunCancelled e -> "run.cancelled";
        };
    }
}
