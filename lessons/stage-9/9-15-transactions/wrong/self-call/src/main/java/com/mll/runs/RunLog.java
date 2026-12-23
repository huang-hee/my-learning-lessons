package com.mll.runs;

import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Component;

/** 给一次运行追加事件，并通知订阅者。 */
@Component
public class RunLog {
    private final RunStore store;
    private final ApplicationEventPublisher events;

    RunLog(RunStore store, ApplicationEventPublisher events) {
        this.store = store;
        this.events = events;
    }

    public void append(String runId, String type, String data) {
        int seq = store.nextSeq(runId);
        RunEvent event = new RunEvent(runId, seq, type, data);
        store.insertEvent(event);
        events.publishEvent(event);
    }
}
