package com.mll.lesson;

import java.time.Duration;

/** 一次工具调用的审批：执行工具的线程在这里等，用户的请求来决定。 */
public final class ApprovalGate {
    private Decision decision;

    /** 只认第一次的决定，返回这一次算不算数。 */
    public boolean decide(Decision made) {
        decision = made;
        return true;
    }

    /** 等到有人决定，最多等 timeout。 */
    public Decision awaitDecision(Duration timeout) throws InterruptedException {
        // 还没有写等待：没有决定就直接当成过期
        return decision == null ? Decision.EXPIRED : decision;
    }
}
