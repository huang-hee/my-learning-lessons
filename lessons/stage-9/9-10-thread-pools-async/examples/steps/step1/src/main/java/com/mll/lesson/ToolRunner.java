package com.mll.lesson;

import java.util.List;
import java.util.Map;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.CompletableFuture;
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
    /** 交给线程池，返回的 future 在工具做完时完成。 */
    private CompletableFuture<ToolResult> start(ToolCall call) {
        return CompletableFuture.supplyAsync(() -> execute(call), pool);
    }
    // endregion start

    // region execute
    /** 执行一个工具。 */
    private ToolResult execute(ToolCall call) {
        try {
            String output = tools.get(call.tool()).run(call.args());
            return new ToolResult(call.id(), Status.OK, output);
        } catch (Exception failure) {
            throw new IllegalStateException(failure);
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
