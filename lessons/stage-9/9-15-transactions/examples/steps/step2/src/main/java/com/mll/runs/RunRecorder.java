package com.mll.runs;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 写入一次运行的结局。 */
@Service
public class RunRecorder {
    private final RunStore store;
    private final RunLog log;

    RunRecorder(RunStore store, RunLog log) {
        this.store = store;
        this.log = log;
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
