package com.mll.lesson;

/** 一次运行的状态，取值和 Agent 服务的接口一致。 */
public enum RunStatus {
    QUEUED,
    RUNNING,
    WAITING_APPROVAL,
    COMPLETED,
    FAILED,
    CANCELLED;

    /** 已经结束，不会再变化。 */
    public boolean isFinished() {
        return this == COMPLETED || this == FAILED || this == CANCELLED;
    }
}
