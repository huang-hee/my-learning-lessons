package com.mll.lesson;

import com.mll.lesson.ToolResult.Status;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CancellationException;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.function.Function;
import java.util.stream.Collectors;

/** 不用执行器的写法：线程自己开、自己中断、自己等。 */
public class ToolGateway {
    private final Map<String, Tool> tools;
    private final Map<String, Semaphore> permits;
    private final Duration timeout;

    public ToolGateway(List<Tool> tools, Map<String, Integer> limits, Duration timeout) {
        this.tools = tools.stream().collect(Collectors.toMap(Tool::name, Function.identity()));
        this.permits =
                limits.entrySet().stream()
                        .collect(Collectors.toMap(Map.Entry::getKey, limit -> new Semaphore(limit.getValue())));
        this.timeout = timeout;
    }

    public List<ToolResult> runAll(List<ToolCall> calls) throws InterruptedException {
        long deadline = System.nanoTime() + timeout.toNanos();
        Run run = new Run();
        for (ToolCall call : calls) {
            FutureTask<String> task = new FutureTask<>(() -> execute(call, run));
            run.tasks.add(task);
            run.threads.add(Thread.ofVirtual().name("tool-" + call.tool()).unstarted(task));
        }
        run.threads.forEach(Thread::start);
        List<ToolResult> results = new ArrayList<>();
        try {
            for (int i = 0; i < calls.size(); i++) {
                results.add(result(calls.get(i).tool(), run.tasks.get(i), deadline));
            }
        } finally {
            run.stop();
        }
        return results;
    }

    private ToolResult result(String tool, FutureTask<String> task, long deadline) throws InterruptedException {
        try {
            String output = task.get(Math.max(0, deadline - System.nanoTime()), TimeUnit.NANOSECONDS);
            return new ToolResult(tool, Status.OK, output);
        } catch (TimeoutException | CancellationException e) {
            return new ToolResult(tool, Status.TIMED_OUT, "到了限时还没有做完");
        } catch (ExecutionException e) {
            return new ToolResult(tool, Status.FAILED, reason(e.getCause()));
        }
    }

    /** 没有消息的异常只写类名，有消息的只写消息。 */
    private static String reason(Throwable cause) {
        String message = cause.getMessage();
        return message == null || message.isBlank() ? cause.getClass().getName() : message;
    }

    private String execute(ToolCall call, Run run) throws Exception {
        Tool tool = tools.get(call.tool());
        if (tool == null) throw new IllegalArgumentException("不认识的工具 " + call.tool());
        Semaphore permit = permits.get(tool.upstream());
        permit.acquire();
        try {
            if (run.stopped) throw new InterruptedException("已经停止");
            return tool.work().run(call.input());
        } finally {
            permit.release();
        }
    }

    /** 一次 runAll 开的全部线程。 */
    private static final class Run {
        final List<FutureTask<String>> tasks = new ArrayList<>();
        final List<Thread> threads = new ArrayList<>();
        volatile boolean stopped;

        /** 中断全部线程，等它们都停下。 */
        void stop() throws InterruptedException {
            stopped = true;
            threads.forEach(Thread::interrupt);
            for (Thread thread : threads) thread.join();
        }
    }
}
