package com.mll.runs;

import org.springframework.stereotype.Component;

/** 给一次运行追加事件，并通知订阅者。 */
@Component
public class RunLog {
    private final RunStore store;
    private final RunFeed feed;

    RunLog(RunStore store, RunFeed feed) {
        this.store = store;
        this.feed = feed;
    }

    public void append(String runId, String type, String data) {
        int seq = store.nextSeq(runId);
        RunEvent event = new RunEvent(runId, seq, type, data);
        store.insertEvent(event);
        feed.publish(event);
    }
}
