package com.mll.agentcore.store;

import com.mll.agentcore.domain.Run;
import com.mll.agentcore.domain.RunError;
import com.mll.agentcore.domain.RunOutcome;
import com.mll.agentcore.domain.RunStatus;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.List;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
public class RunStore {

    // 写进 SQL 的终态列表，与 RunStatus.terminal() 保持一致
    private static final String UNFINISHED = "status NOT IN ('completed','failed','cancelled')";

    private final JdbcClient db;
    private final Json json;

    public RunStore(JdbcClient db, Json json) {
        this.db = db;
        this.json = json;
    }

    public void insert(
            String id,
            String owner,
            String sessionId,
            String input,
            String idempotencyKey,
            String requestHash,
            String createdAt) {
        db.sql("""
                INSERT INTO runs (id, owner, session_id, status, input, idempotency_key,
                                  request_hash, created_at, updated_at)
                VALUES (?, ?, ?, 'queued', ?, ?, ?, ?, ?)
                """)
                .params(id, owner, sessionId, input, idempotencyKey, requestHash, createdAt, createdAt)
                .update();
    }

    /** 按 id 和归属一起查：别人的任务和不存在的任务，对调用方来说没有区别。 */
    public Optional<Run> find(String id, String owner) {
        return db.sql("SELECT * FROM runs WHERE id = ? AND owner = ?")
                .params(id, owner)
                .query(this::toRun)
                .optional();
    }

    /** 执行器内部使用：它只处理已经通过归属检查创建的任务。 */
    public Run get(String id) {
        return db.sql("SELECT * FROM runs WHERE id = ?").param(id).query(this::toRun).single();
    }

    public Optional<Run> findByIdempotencyKey(String owner, String key) {
        return db.sql("SELECT * FROM runs WHERE owner = ? AND idempotency_key = ?")
                .params(owner, key)
                .query(this::toRun)
                .optional();
    }

    /** 任务还没进入终态。 */
    public boolean isUnfinished(String id) {
        return db.sql("SELECT COUNT(*) FROM runs WHERE id = ? AND " + UNFINISHED)
                        .param(id)
                        .query(Integer.class)
                        .single()
                == 1;
    }

    /** 会话里有没有还没结束的任务。 */
    public boolean hasUnfinished(String sessionId) {
        return db.sql("SELECT COUNT(*) FROM runs WHERE session_id = ? AND " + UNFINISHED)
                        .param(sessionId)
                        .query(Integer.class)
                        .single()
                > 0;
    }

    public List<String> unfinishedIds() {
        return db.sql("SELECT id FROM runs WHERE " + UNFINISHED + " ORDER BY created_at")
                .query(String.class)
                .list();
    }

    // region 带条件的更新
    /** 只在任务处于 from 状态时改成 to，返回是否真的改了。 */
    public boolean changeStatus(String id, RunStatus from, RunStatus to, String updatedAt) {
        return db.sql("UPDATE runs SET status = ?, updated_at = ? WHERE id = ? AND status = ?")
                        .params(to.value(), updatedAt, id, from.value())
                        .update()
                == 1;
    }
    // endregion 带条件的更新

    /** 步数加一；任务已经结束时返回 false。 */
    public boolean incrementSteps(String id, String updatedAt) {
        return db.sql("UPDATE runs SET steps = steps + 1, updated_at = ? WHERE id = ? AND "
                                + UNFINISHED)
                        .params(updatedAt, id)
                        .update()
                == 1;
    }

    // region 写终态
    /**
     * 只在任务还没结束时写入终态，返回是否写成功。
     * 取消和完成可能在两个线程里同时发生，两边都调用这里，只有先提交的一方改得到这一行。
     */
    public boolean finish(String id, RunOutcome outcome, String endedAt) {
        String output = outcome instanceof RunOutcome.Completed c ? c.output() : null;
        String error = outcome instanceof RunOutcome.Failed f ? json.write(f.error()) : null;
        return db.sql("""
                        UPDATE runs
                        SET status = ?, output = ?, error = ?, updated_at = ?, ended_at = ?
                        WHERE id = ? AND
                        """ + UNFINISHED)
                        .params(outcome.status().value(), output, error, endedAt, endedAt, id)
                        .update()
                == 1;
    }
    // endregion 写终态

    private Run toRun(ResultSet row, int rowNumber) throws SQLException {
        String error = row.getString("error");
        return new Run(
                row.getString("id"),
                row.getString("owner"),
                row.getString("session_id"),
                RunStatus.of(row.getString("status")),
                row.getString("input"),
                row.getString("output"),
                error == null ? null : json.read(error, RunError.class),
                row.getLong("last_seq"),
                row.getInt("steps"),
                row.getString("request_hash"),
                row.getString("created_at"),
                row.getString("updated_at"),
                row.getString("ended_at"));
    }
}
