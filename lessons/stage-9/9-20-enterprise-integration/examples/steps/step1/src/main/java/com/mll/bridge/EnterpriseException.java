package com.mll.bridge;

import java.time.Duration;

/** 调用企业系统没有成功。kind 说明是哪一种，决定计不计次数、要不要再发。 */
public class EnterpriseException extends Exception {
    // region kinds
    public enum Kind {
        /** 对方现在办不了，换哪一张单都一样：连不上、超时、429、503…… */
        UNAVAILABLE,
        /** 对方不认我们的密钥，要有人去处理：401、403 */
        DENIED,
        /** 对方处理了这一张，没办成：500、回执看不懂 */
        FAILED,
        /** 对方看懂了，拒绝这一张：422 这样的 4xx */
        REFUSED
    }
    // endregion kinds

    private final Kind kind;
    private final Duration retryAfter;

    public EnterpriseException(Kind kind, String message) {
        this(kind, message, Duration.ZERO);
    }

    public EnterpriseException(Kind kind, String message, Duration retryAfter) {
        super(message);
        this.kind = kind;
        this.retryAfter = retryAfter;
    }

    public Kind kind() {
        return kind;
    }

    /** 对方说了等多久再来，没说时是 0。 */
    public Duration retryAfter() {
        return retryAfter;
    }
}
