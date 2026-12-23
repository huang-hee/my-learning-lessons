package com.mll.lesson;

import java.util.HashMap;
import java.util.Map;
import java.util.function.Supplier;

/** 记录每个会话正在进行的运行，同一个会话同时最多一个。 */
public final class RunRegistry {
    private final Map<String, Run> active = new HashMap<>();

    /** 会话空闲就用 launcher 启动一次运行；已经有运行在进行，就返回那一个。 */
    public Run startOrJoin(String sessionId, Supplier<Run> launcher) {
        Run running = active.get(sessionId);
        if (running != null) return running;
        Run started = launcher.get();
        active.put(sessionId, started);
        return started;
    }

    /** 运行结束时调用，返回有没有清掉。会话已经换成别的运行时不动它。 */
    public boolean finish(String sessionId, Run run) {
        return active.remove(sessionId) != null;
    }
}
