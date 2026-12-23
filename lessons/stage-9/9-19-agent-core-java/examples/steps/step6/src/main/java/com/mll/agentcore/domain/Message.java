package com.mll.agentcore.domain;

import com.fasterxml.jackson.annotation.JsonInclude;

/** 会话里的一条消息。后两个字段只有 tool 消息才有。 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record Message(
        String id,
        String runId,
        String role,
        String content,
        String toolCallId,
        String toolName,
        String createdAt) {}
