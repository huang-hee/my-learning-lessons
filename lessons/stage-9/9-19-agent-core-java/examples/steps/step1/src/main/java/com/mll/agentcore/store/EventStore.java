package com.mll.agentcore.store;

import com.mll.agentcore.domain.EventData;
import com.mll.agentcore.domain.RunEvent;
import java.util.List;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
public class EventStore {

    private final JdbcClient db;
    private final Json json;

    public EventStore(JdbcClient db, Json json) {
        this.db = db;
        this.json = json;
    }

    // region 写事件
    /**
     * 序号取任务的 last_seq + 1。加一和取回新值是同一条 UPDATE … RETURNING，
     * 不用先查再写，两个线程不会拿到同一个序号。
     */
    public long insert(String runId, EventData data, String createdAt) {
        long seq = db.sql("""
                UPDATE runs SET last_seq = last_seq + 1, updated_at = ? WHERE id = ?
                RETURNING last_seq
                """)
                .params(createdAt, runId)
                .query(Long.class)
                .single();
        db.sql("INSERT INTO events (run_id, seq, type, data, created_at) VALUES (?, ?, ?, ?, ?)")
                .params(runId, seq, data.type(), json.write(data), createdAt)
                .update();
        return seq;
    }
    // endregion 写事件

    // region 读事件
    /** 序号大于 after 的事件，最多 limit 条。 */
    public List<RunEvent> listAfter(String runId, long after, int limit) {
        return db.sql("SELECT * FROM events WHERE run_id = ? AND seq > ? ORDER BY seq LIMIT ?")
                .params(runId, after, limit)
                .query((row, n) -> new RunEvent(
                        row.getLong("seq"),
                        row.getString("run_id"),
                        row.getString("type"),
                        row.getString("created_at"),
                        row.getString("data")))
                .list();
    }
    // endregion 读事件
}
