package com.mll.agentcore.llm;

import com.fasterxml.jackson.databind.JsonNode;
import com.mll.agentcore.domain.Texts;
import com.mll.agentcore.llm.ModelReply.ModelToolCall;
import java.util.Map;
import java.util.TreeMap;

/**
 * 把一个个流式分片拼成完整的回复。
 *
 * <p>工具调用按 index 拼接：id 只保证出现在第一片，参数可能被切成任意多片，几个调用的分片还会交错。
 */
final class ReplyAccumulator {

    /** 一次回复的文字和工具参数合计的上限，避免异常的模型服务占满内存。 */
    private static final int MAX_REPLY_BYTES = 4 * 1024 * 1024;

    private static final class PartialCall {
        private String id = "";
        private String name = "";
        private final StringBuilder arguments = new StringBuilder();
    }

    private final StringBuilder content = new StringBuilder();
    // TreeMap 按键排序，取结果时就是 index 从小到大
    private final Map<Integer, PartialCall> calls = new TreeMap<>();
    private String pendingSurrogate = "";
    private boolean truncated;
    private int bytes;

    /** 处理一个分片，返回其中新增的文字，没有时为空字符串。 */
    String add(JsonNode chunk) {
        // path 找不到字段时返回「缺失节点」，可以一直往下取，不用每层判空；
        // 用量分片的 choices 是空数组，走到这里取出来的都是缺失节点，自然跳过
        JsonNode choice = chunk.path("choices").path(0);
        if (choice.path("finish_reason").asText().equals("length")) {
            truncated = true;
        }
        JsonNode delta = choice.path("delta");
        for (JsonNode part : delta.path("tool_calls")) {
            addToolCall(part);
        }
        String text = delta.path("content").isTextual()
                ? joinSurrogates(delta.path("content").textValue())
                : "";
        appendText(text);
        return text;
    }

    /** 流结束时调用，返回最后补上的文字：留着的半个表情等不到另一半了，换成 U+FFFD。 */
    String finish() {
        String rest = Texts.repair(pendingSurrogate);
        pendingSurrogate = "";
        appendText(rest);
        return rest;
    }

    ModelReply reply() {
        return new ModelReply(
                content.toString(),
                calls.values().stream()
                        .map(call -> new ModelToolCall(call.id, call.name, call.arguments.toString()))
                        .toList(),
                truncated);
    }

    // region 按 index 拼接
    private void addToolCall(JsonNode part) {
        if (!part.path("index").isInt()) {
            return;
        }
        PartialCall call = calls.computeIfAbsent(part.get("index").intValue(), i -> new PartialCall());
        JsonNode function = part.path("function");
        if (!part.path("id").asText().isEmpty()) {
            call.id = part.get("id").asText();
        }
        if (!function.path("name").asText().isEmpty()) {
            call.name = Texts.repair(function.get("name").asText());
        }
        if (function.path("arguments").isTextual()) {
            String arguments = Texts.repair(function.get("arguments").textValue());
            call.arguments.append(arguments);
            count(arguments);
        }
    }
    // endregion 按 index 拼接

    /**
     * 一个表情在 UTF-16 里占两个 char，模型服务可能把它们分在两个分片里。
     * 末尾落单的前一半先留着，等下一片到了再一起交出去；否则这一段写进数据库就成了问号。
     */
    private String joinSurrogates(String text) {
        String joined = pendingSurrogate + text;
        pendingSurrogate = "";
        int last = joined.length() - 1;
        if (last >= 0 && Character.isHighSurrogate(joined.charAt(last))) {
            pendingSurrogate = joined.substring(last);
            joined = joined.substring(0, last);
        }
        return Texts.repair(joined);
    }

    private void appendText(String text) {
        content.append(text);
        count(text);
    }

    private void count(String text) {
        bytes += Texts.utf8Bytes(text);
        if (bytes > MAX_REPLY_BYTES) {
            throw new ModelException("llm_error", "模型的回复超过 4 MiB");
        }
    }
}
