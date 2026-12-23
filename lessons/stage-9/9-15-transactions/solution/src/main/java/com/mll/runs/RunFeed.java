package com.mll.runs;

import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.Consumer;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionalEventListener;

/** 把事件推给正在看这次运行的页面。 */
@Component
public class RunFeed {
    private final List<Consumer<RunEvent>> subscribers = new CopyOnWriteArrayList<>();

    /** 订阅全部事件，返回的 Runnable 用来取消订阅。 */
    public Runnable subscribe(Consumer<RunEvent> subscriber) {
        subscribers.add(subscriber);
        return () -> subscribers.remove(subscriber);
    }

    // region publish
    @TransactionalEventListener
    void publish(RunEvent event) {
        subscribers.forEach(subscriber -> subscriber.accept(event));
    }
    // endregion publish
}
