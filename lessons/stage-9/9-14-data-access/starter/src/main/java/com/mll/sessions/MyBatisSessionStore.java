package com.mll.sessions;

import java.time.Instant;
import java.util.List;
import org.springframework.stereotype.Repository;

@Repository
public class MyBatisSessionStore implements SessionStore {
    @Override
    public void create(String id, String ownerId, String title, Instant now) {
        throw new IllegalStateException("TODO 第 2 步还没有写");
    }

    @Override
    public void append(String sessionId, Message message) {
        throw new IllegalStateException("TODO 第 2 步还没有写");
    }

    @Override
    public SessionDetail detail(String id) {
        throw new IllegalStateException("TODO 第 2 步还没有写");
    }

    @Override
    public List<SessionSummary> list(SessionFilter filter) {
        throw new IllegalStateException("TODO 第 3 步还没有写");
    }

    @Override
    public int rename(String id, int expectedVersion, String title) {
        throw new IllegalStateException("TODO 第 4 步还没有写");
    }
}
