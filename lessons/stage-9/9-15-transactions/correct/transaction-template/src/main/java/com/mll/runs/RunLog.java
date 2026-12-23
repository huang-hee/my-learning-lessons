package com.mll.runs;

import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/** 给一次运行追加事件，提交之后通知订阅者。 */
@Component
public class RunLog {
    private final RunStore store;
    private final RunFeed feed;

    RunLog(RunStore store, RunFeed feed) {
        this.store = store;
        this.feed = feed;
    }

    public void append(String runId, String type, String data) {
        RunEvent event = new RunEvent(runId, store.nextSeq(runId), type, data);
        store.insertEvent(event);
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                feed.publish(event);
            }
        });
    }
}
