package com.mll.lesson;

/** 把异常翻译成接口的错误响应。整个服务只有这一处做这件事。 */
public final class ErrorResponses {
    private ErrorResponses() {}

    public static ErrorBody toBody(Throwable thrown) {
        return null;
    }
}
