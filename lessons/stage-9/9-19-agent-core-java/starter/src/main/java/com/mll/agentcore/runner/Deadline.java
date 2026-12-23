package com.mll.agentcore.runner;

import com.mll.agentcore.Todo;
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
        // TODO 第 4 步：把 work 包成 FutureTask，在虚拟线程里执行，用 get(时限) 等它。
        // 超时、出错、被中断时都不能让那个线程继续跑。
        throw Todo.unfinished(4, "Deadline.callWithin");
    }
    // endregion 限时执行
}
