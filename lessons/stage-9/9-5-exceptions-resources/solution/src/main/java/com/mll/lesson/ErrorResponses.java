package com.mll.lesson;

import java.util.Locale;

/** 把异常翻译成接口的错误响应。整个服务只有这一处做这件事。 */
public final class ErrorResponses {
    private ErrorResponses() {}

    // region to-body
    public static ErrorBody toBody(Throwable thrown) {
        for (Throwable current = thrown; current != null; current = current.getCause()) {
            if (current instanceof AgentException known) {
                return body(known.code(), known.getMessage());
            }
        }
        // 没料到的异常只说「内部错误」，原文写进日志，不给调用方
        return body(ErrorCode.INTERNAL_ERROR, "服务内部错误");
    }

    private static ErrorBody body(ErrorCode code, String message) {
        return new ErrorBody(code.status(), code.name().toLowerCase(Locale.ROOT), message, code.retryable());
    }
    // endregion to-body
}
