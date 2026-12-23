package com.mll.agentcore.store;

import com.mll.agentcore.domain.Message;
import java.util.List;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
public class MessageStore {

    private final JdbcClient db;

    public MessageStore(JdbcClient db) {
        this.db = db;
    }

    // region 会话消息
    public void insert(String sessionId, Message message) {
        db.sql("""
                INSERT INTO messages (id, session_id, run_id, role, content,
                                      tool_call_id, tool_name, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """)
                .params(message.id(), sessionId, message.runId(), message.role(), message.content(),
                        message.toolCallId(), message.toolName(), message.createdAt())
                .update();
    }

    /** 一个会话的全部消息，按写入顺序。 */
    public List<Message> list(String sessionId) {
        return db.sql("SELECT * FROM messages WHERE session_id = ? ORDER BY position")
                .param(sessionId)
                .query((row, n) -> new Message(
                        row.getString("id"),
                        row.getString("run_id"),
                        row.getString("role"),
                        row.getString("content"),
                        row.getString("tool_call_id"),
                        row.getString("tool_name"),
                        row.getString("created_at")))
                .list();
    }
    // endregion 会话消息
}
