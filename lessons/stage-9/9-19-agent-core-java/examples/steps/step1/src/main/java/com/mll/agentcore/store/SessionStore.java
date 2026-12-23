package com.mll.agentcore.store;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
public class SessionStore {

    private final JdbcClient db;

    public SessionStore(JdbcClient db) {
        this.db = db;
    }

    public void insert(String id, String owner, String createdAt) {
        db.sql("INSERT INTO sessions (id, owner, created_at) VALUES (?, ?, ?)")
                .params(id, owner, createdAt)
                .update();
    }

    /** 按 id 和归属一起查：别人的会话和不存在的会话，对调用方来说没有区别。 */
    public boolean exists(String id, String owner) {
        return db.sql("SELECT 1 FROM sessions WHERE id = ? AND owner = ?")
                .params(id, owner)
                .query(Integer.class)
                .optional()
                .isPresent();
    }
}
