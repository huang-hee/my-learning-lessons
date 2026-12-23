package com.mll.bridge;

import java.util.List;
import org.springframework.http.HttpStatus;

/** 业务上不能做，直接抛出它，由 ApiExceptionHandler 翻译成响应。 */
public class ApiException extends RuntimeException {
    private final HttpStatus status;
    private final ApiError body;

    public ApiException(HttpStatus status, String code, String message) {
        super(code + "：" + message);
        this.status = status;
        this.body = ApiError.of(code, message);
    }

    private ApiException(List<String> fields) {
        super("invalid_request：" + fields);
        this.status = HttpStatus.BAD_REQUEST;
        this.body = ApiError.ofFields(fields);
    }

    /** 400，写明哪几个字段不对。 */
    public static ApiException invalidFields(List<String> fields) {
        return new ApiException(fields);
    }

    /** 404。不存在和不给看，回答是一样的。 */
    public static ApiException notFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "not_found", "没有这张申请单");
    }

    public HttpStatus status() {
        return status;
    }

    public ApiError body() {
        return body;
    }
}
