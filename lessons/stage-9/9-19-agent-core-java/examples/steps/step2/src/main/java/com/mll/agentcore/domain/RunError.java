package com.mll.agentcore.domain;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.Map;

/** 任务失败的原因。details 没有时不出现在 JSON 里。 */
public record RunError(
        String code,
        String message,
        @JsonInclude(JsonInclude.Include.NON_NULL) Map<String, Object> details) {

    public RunError(String code, String message) {
        this(code, message, null);
    }
}
