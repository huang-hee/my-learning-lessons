package com.mll.runs;

import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/** 新建和执行一次运行。 */
@Service
public class RunService {
    private final RunStore store;
    private final RunLog log;
    private final ModelClient model;
    private final TransactionTemplate transaction;

    RunService(
            RunStore store, RunLog log, ModelClient model,
            TransactionTemplate transaction) {
        this.store = store;
        this.log = log;
        this.model = model;
        this.transaction = transaction;
    }

    /** 新建一次运行，写入用户的消息和 run.started 事件，返回编号。 */
    public String create(String input) {
        return transaction.execute(status -> {
            String runId = "run_" + UUID.randomUUID();
            store.insertRun(runId);
            log.append(runId, "run.started", "");
            store.insertMessage(runId, "user", input);
            return runId;
        });
    }

    /** 问模型，写入回复。中途出错时，把这次运行记成失败。 */
    public void execute(String runId) {
        try {
            String output = model.reply(store.question(runId));
            transaction.executeWithoutResult(status -> {
                store.endRun(runId, "succeeded");
                store.insertMessage(runId, "assistant", output);
                log.append(runId, "run.completed", output);
            });
        } catch (RuntimeException e) {
            transaction.executeWithoutResult(status -> {
                store.endRun(runId, "failed");
                log.append(runId, "run.failed", e.getClass().getSimpleName());
            });
        }
    }
}
