package com.mll.runs;

import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/** 给一次运行追加事件，并通知订阅者。 */
@Component
public class RunLog {
    private final RunStore store;
    private final ApplicationEventPublisher events;

    RunLog(RunStore store, ApplicationEventPublisher events) {
        this.store = store;
        this.events = events;
    }

    /** 必须在事务里调用，提交之后才会通知订阅者。 */
    @Transactional(propagation = Propagation.MANDATORY)
    public void append(String runId, String type, String data) {
        int seq = store.nextSeq(runId);
        RunEvent event = new RunEvent(runId, seq, type, data);
        store.insertEvent(event);
        events.publishEvent(event);
    }
}
