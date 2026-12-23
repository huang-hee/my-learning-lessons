package com.mll.events;

import java.util.function.Consumer;

/** 按类型分发事件：先用 on 登记处理函数，再用 publish 发出事件。 */
public final class EventBus {
    public void on(Class<?> type, Consumer<RunEvent> handler) {}

    public void publish(RunEvent event) {}
}
