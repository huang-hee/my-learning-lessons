package com.mll.agentcore.web;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.Map;

/** 规格规定的错误格式：{ "error": { "code", "message", "details"? } }。 */
public record ErrorBody(Detail error) {

    public record Detail(
            String code,
            String message,
            @JsonInclude(JsonInclude.Include.NON_NULL) Map<String, Object> details) {}

    public static ErrorBody of(String code, String message) {
        return new ErrorBody(new Detail(code, message, null));
    }
}
