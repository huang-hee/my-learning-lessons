package com.mll.lesson;

/** 错误码。每种失败对应哪个 HTTP 状态、重试有没有用，都在这里定好。 */
public enum ErrorCode {
    SESSION_NOT_FOUND(404, false),
    SESSION_CORRUPTED(422, false),
    SESSION_UNAVAILABLE(503, true),
    STORE_UNAVAILABLE(503, true),
    INTERNAL_ERROR(500, false);

    private final int status;
    private final boolean retryable;

    ErrorCode(int status, boolean retryable) {
        this.status = status;
        this.retryable = retryable;
    }

    public int status() {
        return status;
    }

    public boolean retryable() {
        return retryable;
    }
}
