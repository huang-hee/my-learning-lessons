package com.mll.runs;

import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 新建和执行一次运行。 */
@Service
public class RunService {
    // region fields
    private final RunStore store;
    private final RunLog log;
    private final ModelClient model;
    private final RunRecorder recorder;

    RunService(
            RunStore store, RunLog log, ModelClient model,
            RunRecorder recorder) {
        this.store = store;
        this.log = log;
        this.model = model;
        this.recorder = recorder;
    }
    // endregion fields

    // region create
    /** 新建一次运行，写入用户的消息和 run.started 事件，返回编号。 */
    @Transactional
    public String create(String input) {
        String runId = "run_" + UUID.randomUUID();
        store.insertRun(runId);
        store.insertMessage(runId, "user", input);
        log.append(runId, "run.started", "");
        return runId;
    }
    // endregion create

    // region execute
    /** 问模型，写入回复。中途出错时，把这次运行记成失败。 */
    public void execute(String runId) {
        try {
            String output = model.reply(store.question(runId));
            recorder.finish(runId, output);
        } catch (RuntimeException e) {
            recorder.fail(runId, e);
        }
    }
    // endregion execute
}
