package com.mll.lesson;

/** 模型要求执行的一次工具调用。 */
public record ToolCall(String id, String tool, String args) {}
