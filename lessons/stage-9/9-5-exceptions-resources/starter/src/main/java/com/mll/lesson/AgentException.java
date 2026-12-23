package com.mll.lesson;

/** 业务代码里唯一会往上抛的异常。调用方看错误码决定怎么办，看 cause 知道根本原因。 */
public class AgentException extends RuntimeException {
    private final ErrorCode code;

    public AgentException(ErrorCode code, String message, Throwable cause) {
        this.code = code;
    }

    public AgentException(ErrorCode code, String message) {
        this(code, message, null);
    }

    public ErrorCode code() {
        return code;
    }
}
