package com.mll.lesson;

/** 一次工具调用的结果。output 在成功时是工具的返回值，其他情况是原因。 */
public record ToolResult(String callId, Status status, String output) {}
