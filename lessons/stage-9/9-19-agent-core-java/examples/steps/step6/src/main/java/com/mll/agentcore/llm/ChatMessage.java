package com.mll.agentcore.llm;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.List;

/** 发给模型的一条消息，格式与 OpenAI Chat Completions 一致。不同角色用到的字段不同。 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record ChatMessage(
        String role, String content, List<ToolCallRef> toolCalls, String toolCallId) {

    public record ToolCallRef(String id, String type, FunctionCall function) {}

    public record FunctionCall(String name, String arguments) {}

    public static ChatMessage of(String role, String content) {
        return new ChatMessage(role, content, null, null);
    }

    /** 带工具调用的模型回复，下一步请求时原样带回去。 */
    public static ChatMessage assistant(ModelReply reply) {
        List<ToolCallRef> calls = reply.toolCalls().stream()
                .map(call -> new ToolCallRef(
                        call.id(), "function", new FunctionCall(call.name(), call.arguments())))
                .toList();
        return new ChatMessage("assistant", reply.content(), calls, null);
    }

    public static ChatMessage toolResult(String toolCallId, String content) {
        return new ChatMessage("tool", content, null, toolCallId);
    }
}
