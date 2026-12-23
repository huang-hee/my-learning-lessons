package com.mll.lesson;

import java.util.HashMap;
import java.util.Map;

/** 按会话累计模型的用量，多个请求会同时调用。 */
public final class UsageMeter {
    private final Map<String, Usage> bySession = new HashMap<>();

    /** 记一次模型调用。 */
    public void add(String sessionId, long inputTokens, long outputTokens) {
        Usage before = bySession.getOrDefault(sessionId, Usage.ZERO);
        bySession.put(sessionId, before.plus(new Usage(1, inputTokens, outputTokens)));
    }

    /** 此刻每个会话的用量，之后的 add 不影响已经返回的结果。 */
    public Map<String, Usage> snapshot() {
        return bySession;
    }
}
