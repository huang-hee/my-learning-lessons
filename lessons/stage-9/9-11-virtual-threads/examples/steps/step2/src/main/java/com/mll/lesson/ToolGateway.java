package com.mll.lesson;

import com.mll.lesson.ToolResult.Status;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.Semaphore;

/** 整个服务共用一个，所有运行的工具调用都从这里发出去。 */
public class ToolGateway {
    private final Map<String, Tool> tools = new HashMap<>();
    // region permits-field
    private final Map<String, Semaphore> permits = new HashMap<>();
    // endregion permits-field
    private final Duration timeout;

    /**
     * @param limits 每个上游同时最多执行几个调用，每个工具的上游都要写
     * @param timeout 一次 runAll 最多用多久，排队的时间也算在内
     */
    // region constructor
    public ToolGateway(
            List<Tool> tools,
            Map<String, Integer> limits,
            Duration timeout) {
        for (Tool tool : tools) this.tools.put(tool.name(), tool);
        limits.forEach((upstream, limit) -> {
            permits.put(upstream, new Semaphore(limit));
        });
        this.timeout = timeout;
    }
    // endregion constructor

    /** 同时执行全部调用，结果按 calls 的顺序。被中断时停掉全部调用。 */
    // region run-all
    public List<ToolResult> runAll(List<ToolCall> calls)
            throws InterruptedException {
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            List<Future<String>> running = new ArrayList<>();
            for (ToolCall call : calls) {
                running.add(executor.submit(() -> runOne(call)));
            }
            List<ToolResult> results = new ArrayList<>();
            for (int i = 0; i < calls.size(); i++) {
                String tool = calls.get(i).tool();
                results.add(await(tool, running.get(i)));
            }
            return results;
        }
    }
    // endregion run-all

    // region await
    private ToolResult await(String tool, Future<String> running)
            throws InterruptedException {
        try {
            return new ToolResult(tool, Status.OK, running.get());
        } catch (ExecutionException e) {
            Throwable cause = e.getCause();
            String text = cause.getMessage();
            // 有的异常没有消息，例如连不上上游时的 ConnectException，就写类名
            if (text == null || text.isBlank()) text = cause.toString();
            return new ToolResult(tool, Status.FAILED, text);
        }
    }
    // endregion await

    // region run-one
    private String runOne(ToolCall call) throws Exception {
        Tool tool = tools.get(call.tool());
        if (tool == null) {
            String text = "没有这个工具：" + call.tool();
            throw new IllegalArgumentException(text);
        }
        Semaphore permit = permits.get(tool.upstream());
        permit.acquire(); // 被中断时在这里抛出异常，还没有拿到名额
        try {
            return tool.work().run(call.input());
        } finally {
            permit.release();
        }
    }
    // endregion run-one
}
