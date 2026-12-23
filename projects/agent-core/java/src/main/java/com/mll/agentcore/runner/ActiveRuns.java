package com.mll.agentcore.runner;

import com.fasterxml.jackson.databind.JsonNode;
import com.mll.agentcore.domain.Decision;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionalEventListener;

/** 本进程里正在执行的任务：知道每个任务在哪个线程上，才能叫醒它或让它停下。 */
@Component
public class ActiveRuns {

    /** 取消已经提交。 */
    public record RunCancelled(String runId) {}

    /** 用户的决定已经提交。arguments 是最终执行的参数。 */
    public record ApprovalDecided(
            String runId, String callId, Decision decision, JsonNode arguments) {}

    // region 正在执行的任务
    /** 一个正在执行的任务，由执行它的线程创建。 */
    public static final class ActiveRun {

        private final Thread thread = Thread.currentThread();
        private final Map<String, CompletableFuture<ApprovalDecided>> approvals =
                new ConcurrentHashMap<>();
        private volatile boolean stopped;

        /** 为 true 时，执行线程里冒出来的任何异常都是「被叫停」造成的，不是任务失败。 */
        public boolean stopped() {
            return stopped;
        }

        /** 登记「我要等这个调用的决定」。必须在写 tool.approval_required 之前调用。 */
        public CompletableFuture<ApprovalDecided> expectApproval(String callId) {
            return approvals.computeIfAbsent(callId, id -> new CompletableFuture<>());
        }

        private void stop() {
            // 先立标记再中断：执行线程被中断惊醒时，一定看得到 stopped
            stopped = true;
            thread.interrupt();
        }
    }

    // endregion 正在执行的任务

    private final Map<String, ActiveRun> runs = new ConcurrentHashMap<>();

    public ActiveRun enter(String runId) {
        ActiveRun run = new ActiveRun();
        runs.put(runId, run);
        return run;
    }

    public void leave(String runId) {
        runs.remove(runId);
    }

    // region 叫停与送达决定
    @TransactionalEventListener
    public void onCancelled(RunCancelled event) {
        ActiveRun run = runs.get(event.runId());
        if (run != null) {
            run.stop();
        }
    }

    @TransactionalEventListener
    public void onDecided(ApprovalDecided event) {
        ActiveRun run = runs.get(event.runId());
        if (run != null) {
            run.expectApproval(event.callId()).complete(event);
        }
    }
    // endregion 叫停与送达决定

    public void stopAll() {
        runs.values().forEach(ActiveRun::stop);
    }
}
