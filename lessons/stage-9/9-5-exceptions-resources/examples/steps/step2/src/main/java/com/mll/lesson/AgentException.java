package com.mll.lesson;

import java.util.Objects;

/** 业务代码里唯一会往上抛的异常。调用方看错误码决定怎么办，看 cause 知道根本原因。 */
public class AgentException extends RuntimeException {
    private final ErrorCode code;

    // region constructors
    public AgentException(ErrorCode code, String message, Throwable cause) {
        super(message, cause);
        this.code = Objects.requireNonNull(code);
    }

    public AgentException(ErrorCode code, String message) {
        this(code, message, null);
    }
    // endregion constructors

    public ErrorCode code() {
        return code;
    }
}
