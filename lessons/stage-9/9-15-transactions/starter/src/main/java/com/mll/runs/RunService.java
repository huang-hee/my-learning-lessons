package com.mll.runs;

import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 新建和执行一次运行。 */
@Service
public class RunService {
    private final RunStore store;
    private final RunLog log;
    private final ModelClient model;

    RunService(RunStore store, RunLog log, ModelClient model) {
        this.store = store;
        this.log = log;
        this.model = model;
    }

    /** 新建一次运行，写入用户的消息和 run.started 事件，返回编号。 */
    @Transactional
    public String create(String input) {
        String runId = "run_" + UUID.randomUUID();
        store.insertRun(runId);
        // 这两条互不依赖，同时写更快
        CompletableFuture<Void> message =
                CompletableFuture.runAsync(() -> store.insertMessage(runId, "user", input));
        CompletableFuture<Void> event =
                CompletableFuture.runAsync(() -> log.append(runId, "run.started", ""));
        CompletableFuture.allOf(message, event).join();
        return runId;
    }

    /** 问模型，写入回复。中途出错时，把这次运行记成失败。 */
    public void execute(String runId) {
        try {
            String output = model.reply(store.question(runId));
            finish(runId, output);
        } catch (RuntimeException e) {
            fail(runId, e);
        }
    }

    @Transactional
    public void finish(String runId, String output) {
        store.insertMessage(runId, "assistant", output);
        log.append(runId, "run.completed", output);
        store.endRun(runId, "succeeded");
    }

    @Transactional
    public void fail(String runId, RuntimeException error) {
        log.append(runId, "run.failed", error.getClass().getSimpleName());
        store.endRun(runId, "failed");
    }
}
