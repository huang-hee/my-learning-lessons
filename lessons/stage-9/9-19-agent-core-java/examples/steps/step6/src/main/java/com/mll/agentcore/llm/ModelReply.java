package com.mll.agentcore.llm;

import java.util.List;

/** 一次完整的模型回复。truncated：因为长度上限停下，文字收全了但模型没写完。 */
public record ModelReply(String content, List<ModelToolCall> toolCalls, boolean truncated) {

    /** id 是模型给的，回传工具结果时要原样带上；arguments 是参数原文，不一定是合法 JSON。 */
    public record ModelToolCall(String id, String name, String arguments) {}
}
