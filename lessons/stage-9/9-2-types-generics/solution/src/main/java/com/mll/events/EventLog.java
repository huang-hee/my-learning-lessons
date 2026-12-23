package com.mll.events;

import java.util.ArrayList;
import java.util.List;

/** 处理一批事件。 */
public final class EventLog {
    private EventLog() {}

    // region select
    /** 按类型挑出事件，结果保持原来的顺序。 */
    public static <T extends RunEvent> List<T> select(List<? extends RunEvent> events, Class<T> type) {
        List<T> found = new ArrayList<>();
        for (RunEvent event : events) {
            if (type.isInstance(event)) found.add(type.cast(event));
        }
        return found;
    }
    // endregion select

    // region copy-all
    /** 把 from 里的全部元素加到 to 的末尾。 */
    public static <T> void copyAll(List<? extends T> from, List<? super T> to) {
        for (T item : from) {
            to.add(item);
        }
    }
    // endregion copy-all
}
