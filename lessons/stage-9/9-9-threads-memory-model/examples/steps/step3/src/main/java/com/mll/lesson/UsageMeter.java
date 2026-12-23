package com.mll.lesson;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/** 按会话累计模型的用量，多个请求会同时调用。 */
public final class UsageMeter {
    private final ConcurrentHashMap<String, Usage> bySession = new ConcurrentHashMap<>();

    /** 记一次模型调用。 */
    public void add(String sessionId, long inputTokens, long outputTokens) {
        bySession.merge(sessionId, new Usage(1, inputTokens, outputTokens), Usage::plus);
    }

    /** 此刻每个会话的用量，之后的 add 不影响已经返回的结果。 */
    public Map<String, Usage> snapshot() {
        return Map.copyOf(bySession);
    }
}
