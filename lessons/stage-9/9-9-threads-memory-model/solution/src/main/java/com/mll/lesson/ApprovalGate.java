package com.mll.lesson;

import java.time.Duration;
import java.util.concurrent.TimeUnit;

/** 一次工具调用的审批：执行工具的线程在这里等，用户的请求来决定。 */
public final class ApprovalGate {
    private Decision decision;

    /** 只认第一次的决定，返回这一次算不算数。 */
    public synchronized boolean decide(Decision made) {
        if (decision != null) return false;
        decision = made;
        notifyAll();
        return true;
    }

    /** 等到有人决定，最多等 timeout。 */
    public synchronized Decision awaitDecision(Duration timeout) throws InterruptedException {
        long deadline = System.nanoTime() + timeout.toNanos();
        while (decision == null) {
            long left = deadline - System.nanoTime();
            if (left <= 0) return Decision.EXPIRED;
            TimeUnit.NANOSECONDS.timedWait(this, left);
        }
        return decision;
    }
}
