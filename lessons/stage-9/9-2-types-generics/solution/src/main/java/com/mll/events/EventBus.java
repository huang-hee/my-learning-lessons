package com.mll.events;

import java.util.ArrayList;
import java.util.List;
import java.util.function.Consumer;

/** 按类型分发事件：先用 on 登记处理函数，再用 publish 发出事件。 */
public final class EventBus {
    // region bus
    /** 一次登记。类型和处理函数放在一起，T 保证两者对得上。 */
    private record Subscription<T extends RunEvent>(Class<T> type, Consumer<? super T> handler) {
        void deliver(RunEvent event) {
            if (type.isInstance(event)) handler.accept(type.cast(event));
        }
    }

    private final List<Subscription<?>> subscriptions = new ArrayList<>();

    public <T extends RunEvent> void on(Class<T> type, Consumer<? super T> handler) {
        subscriptions.add(new Subscription<>(type, handler));
    }

    public void publish(RunEvent event) {
        for (Subscription<?> subscription : subscriptions) {
            subscription.deliver(event);
        }
    }
    // endregion bus
}
