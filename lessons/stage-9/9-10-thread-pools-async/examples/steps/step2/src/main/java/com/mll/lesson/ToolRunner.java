package com.mll.lesson;

import java.util.List;
import java.util.Map;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/** 并行执行一批工具调用，每个调用都会得到一个结果，不会因为其中一个失败就全部失败。 */
public final class ToolRunner implements AutoCloseable {
    // region fields
    private final Map<String, Tool> tools;
    private final Limits limits;
    private final ThreadPoolExecutor pool;
    // endregion fields

    // region pool
    public ToolRunner(Map<String, Tool> tools, Limits limits) {
        this.tools = Map.copyOf(tools);
        this.limits = limits;
        AtomicInteger next = new AtomicInteger(1);
        pool = new ThreadPoolExecutor(
                limits.maxConcurrent(),
                limits.maxConcurrent(),
                0, TimeUnit.SECONDS,
                new ArrayBlockingQueue<>(limits.queueCapacity()),
                task -> new Thread(task, "tool-" + next.getAndIncrement()),
                new ThreadPoolExecutor.AbortPolicy());
    }
    // endregion pool

    // region run-all
    /** 并行执行全部调用，按传入的顺序返回结果。等待时被中断就取消还没做完的。 */
    public List<ToolResult> runAll(List<ToolCall> calls) throws InterruptedException {
        List<CompletableFuture<ToolResult>> results = calls.stream().map(this::start).toList();
        CompletableFuture.allOf(results.toArray(CompletableFuture[]::new)).join();
        return results.stream().map(CompletableFuture::join).toList();
    }
    // endregion run-all

    // region start
    /** 交给线程池，返回的 future 一定会完成：做完、失败或放不下。 */
    private CompletableFuture<ToolResult> start(ToolCall call) {
        CompletableFuture<ToolResult> result = new CompletableFuture<>();
        try {
            pool.execute(() -> result.complete(execute(call)));
        } catch (RejectedExecutionException full) {
            result.complete(new ToolResult(call.id(), Status.REJECTED, "工具太忙，稍后再试"));
        }
        return result;
    }
    // endregion start

    // region execute
    /** 在线程池的线程上执行，把每种结局都变成 ToolResult，不抛异常。 */
    private ToolResult execute(ToolCall call) {
        Tool tool = tools.get(call.tool());
        if (tool == null) {
            return new ToolResult(call.id(), Status.FAILED, "没有这个工具：" + call.tool());
        }
        try {
            return new ToolResult(call.id(), Status.OK, tool.run(call.args()));
        } catch (InterruptedException stopped) {
            return new ToolResult(call.id(), Status.CANCELLED, "执行时被中断");
        } catch (Throwable failure) {
            // Error 也要接住，否则它留在没人看的 Future 里，调用方只能等到超时
            String message = failure.getMessage();
            return new ToolResult(call.id(), Status.FAILED, message == null ? failure.toString() : message);
        }
    }
    // endregion execute

    // region close
    /** 不再接新的调用。 */
    @Override
    public void close() {
        pool.shutdown();
    }
    // endregion close
}
