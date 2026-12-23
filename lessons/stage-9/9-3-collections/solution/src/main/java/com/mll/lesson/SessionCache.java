package com.mll.lesson;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** 只保留最近用过的 capacity 个会话。读和写都算「用过」。 */
public final class SessionCache {
    // region session-cache
    private final Map<String, Session> sessions;

    public SessionCache(int capacity) {
        sessions = new LinkedHashMap<>(16, 0.75f, true) {
            @Override
            protected boolean removeEldestEntry(Map.Entry<String, Session> eldest) {
                return size() > capacity;
            }
        };
    }

    public void put(Session session) {
        sessions.put(session.id(), session);
    }

    /** 没有这个会话时返回 null。 */
    public Session get(String id) {
        return sessions.get(id);
    }

    /** 会话 id 的快照，从最久没用过的到最近用过的。 */
    public List<String> ids() {
        return List.copyOf(sessions.keySet());
    }
    // endregion session-cache
}
