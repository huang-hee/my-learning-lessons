package com.mll.bridge;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.List;

/** 错误响应体，和前几个阶段的服务一样。 */
public record ApiError(Body error) {
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Body(String code, String message, Details details) {}

    public record Details(List<String> fields) {}

    public static ApiError of(String code, String message) {
        return new ApiError(new Body(code, message, null));
    }

    public static ApiError ofFields(List<String> fields) {
        String message = "这些字段不对：" + String.join("、", fields);
        return new ApiError(new Body("invalid_request", message, new Details(fields)));
    }
}
