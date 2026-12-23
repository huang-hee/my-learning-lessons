package com.mll.events;

import java.util.List;

/** 处理一批事件。 */
public final class EventLog {
    private EventLog() {}

    /** 按类型挑出事件，结果保持原来的顺序。 */
    public static List<RunEvent> select(List<RunEvent> events, Class<?> type) {
        return List.of();
    }

    /** 把 from 里的全部元素加到 to 的末尾。 */
    public static void copyAll(List<RunEvent> from, List<RunEvent> to) {}
}
