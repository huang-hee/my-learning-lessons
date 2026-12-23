package com.mll.sessions;

import java.time.Instant;
import java.util.List;

/** 会话的存取。用 JPA 和 MyBatis 各实现一遍。 */
public interface SessionStore {
    void create(String id, String ownerId, String title, Instant now);

    /**
     * 追加一条消息，并把会话的 updatedAt 改成消息的时间，不改变版本号。
     * 会话不存在时抛出 SessionNotFoundException。
     */
    void append(String sessionId, Message message);

    /** 会话不存在时抛出 SessionNotFoundException。 */
    SessionDetail detail(String id);

    /** 最近活跃的在前。 */
    List<SessionSummary> list(SessionFilter filter);

    /**
     * 改名，返回新的版本号。expectedVersion 是读出会话时看到的版本号，
     * 和数据库里的不同就抛出 SessionConflictException。
     */
    int rename(String id, int expectedVersion, String title);
}
