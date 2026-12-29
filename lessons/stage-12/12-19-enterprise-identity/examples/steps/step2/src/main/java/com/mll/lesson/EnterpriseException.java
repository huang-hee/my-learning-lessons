package com.mll.lesson;

import java.io.IOException;

/** 企业系统没有办成。说明会进日志，所以不写凭据、令牌和对方返回的原文。 */
final class EnterpriseException extends IOException {
    private static final long serialVersionUID = 1L;

    private final int status;

    /** status 是对方返回的状态码；回答看不懂时用 502。 */
    EnterpriseException(int status, String message) {
        super(message);
        this.status = status;
    }

    int status() {
        return status;
    }
}
