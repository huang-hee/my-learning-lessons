package com.mll.agentcore.runner;

import java.time.Duration;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/** 给一段阻塞的工作加上总时限。 */
public final class Deadline {

    private Deadline() {}

    // region 限时执行
    /**
     * 在新的虚拟线程里执行 work，最多等 limit。到时间抛 TimeoutException，不管 work 停没停下；
     * work 自己抛的异常原样抛出；当前线程被中断时抛 InterruptedException。
     *
     * <p>无论哪种原因提前离开，finally 都会中断 work 所在的线程，它不会在后台一直跑下去。
     */
    public static <T> T callWithin(Duration limit, Callable<T> work) throws Exception {
        FutureTask<T> task = new FutureTask<>(work);
        Thread.ofVirtual().name("deadline").start(task);
        try {
            return task.get(limit.toMillis(), TimeUnit.MILLISECONDS);
        } catch (ExecutionException e) {
            // FutureTask 把 work 的异常包了一层，拆开它，调用方才能按类型处理
            if (e.getCause() instanceof Exception cause) {
                throw cause;
            }
            throw e;
        } finally {
            // 已经做完时什么都不发生
            task.cancel(true);
        }
    }
    // endregion 限时执行
}
