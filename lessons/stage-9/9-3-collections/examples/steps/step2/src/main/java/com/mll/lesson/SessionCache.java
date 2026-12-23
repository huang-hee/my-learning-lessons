package com.mll.lesson;

import java.util.List;

/** 只保留最近用过的 capacity 个会话。读和写都算「用过」。 */
public final class SessionCache {
    public SessionCache(int capacity) {}

    public void put(Session session) {}

    /** 没有这个会话时返回 null。 */
    public Session get(String id) {
        return null;
    }

    /** 会话 id 的快照，从最久没用过的到最近用过的。 */
    public List<String> ids() {
        return List.of();
    }
}
