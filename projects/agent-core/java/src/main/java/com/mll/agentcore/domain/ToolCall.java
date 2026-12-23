package com.mll.agentcore.domain;

/** 数据库里的一个工具调用。decision 在用户决定之前是 null。 */
public record ToolCall(
        String id, String runId, String name, String arguments, String status, Decision decision) {}
