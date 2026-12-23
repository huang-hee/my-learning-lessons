package com.mll.agentcore.service;

import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;

/** 要返回给调用方的错误。业务代码抛出它，由 web/ApiErrors 统一写成规格规定的格式。 */
public class ApiException extends RuntimeException {

    private final HttpStatus status;
    private final String code;
    private final Map<String, Object> details;

    public ApiException(HttpStatus status, String code, String message) {
        this(status, code, message, null);
    }

    public ApiException(
            HttpStatus status, String code, String message, Map<String, Object> details) {
        super(message);
        this.status = status;
        this.code = code;
        this.details = details;
    }

    /** 不存在和属于别人是同一种回答，不暴露它是否存在。 */
    public static ApiException notFound(String what) {
        return new ApiException(HttpStatus.NOT_FOUND, "not_found", what + "不存在");
    }

    public static ApiException invalidRequest(List<String> fields) {
        return new ApiException(HttpStatus.BAD_REQUEST, "invalid_request",
                "请求不合法：" + String.join("、", fields), Map.of("fields", fields));
    }

    public static ApiException conflict(String code, String message) {
        return new ApiException(HttpStatus.CONFLICT, code, message);
    }

    public HttpStatus status() {
        return status;
    }

    public String code() {
        return code;
    }

    public Map<String, Object> details() {
        return details;
    }
}
