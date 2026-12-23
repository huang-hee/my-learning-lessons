package com.mll.agentcore.domain;

import com.fasterxml.jackson.annotation.JsonValue;
import java.util.Locale;

/** 任务状态。数据库和接口里用小写加下划线的写法，如 waiting_approval。 */
public enum RunStatus {
    QUEUED,
    RUNNING,
    WAITING_APPROVAL,
    COMPLETED,
    FAILED,
    CANCELLED;

    /** 终态的任务不再变化，状态和事件都一样。 */
    public boolean terminal() {
        return this == COMPLETED || this == FAILED || this == CANCELLED;
    }

    @JsonValue
    public String value() {
        return name().toLowerCase(Locale.ROOT);
    }

    public static RunStatus of(String value) {
        return valueOf(value.toUpperCase(Locale.ROOT));
    }
}
