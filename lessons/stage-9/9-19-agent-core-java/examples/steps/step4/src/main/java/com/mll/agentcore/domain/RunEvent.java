package com.mll.agentcore.domain;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.annotation.JsonRawValue;

/** 从数据库读出的一个事件，直接就是推送给客户端的样子；data 已经是 JSON 文本，原样写出。 */
public record RunEvent(
        long seq,
        String runId,
        String type,
        @JsonProperty("at") String createdAt,
        @JsonRawValue String data) {

    public boolean terminal() {
        return switch (type) {
            case "run.completed", "run.failed", "run.cancelled" -> true;
            default -> false;
        };
    }
}
