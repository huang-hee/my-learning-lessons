package com.mll.agentcore.store;

import com.mll.agentcore.domain.Decision;
import com.mll.agentcore.domain.ToolCall;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
public class ToolCallStore {

    private final JdbcClient db;

    public ToolCallStore(JdbcClient db) {
        this.db = db;
    }

    public void insert(String id, String runId, String name, String arguments, String createdAt) {
        db.sql("""
                INSERT INTO tool_calls (id, run_id, name, arguments, status, created_at, updated_at)
                VALUES (?, ?, ?, ?, 'requested', ?, ?)
                """)
                .params(id, runId, name, arguments, createdAt, createdAt)
                .update();
    }

    public Optional<ToolCall> find(String runId, String id) {
        return db.sql("SELECT * FROM tool_calls WHERE run_id = ? AND id = ?")
                .params(runId, id)
                .query((row, n) -> new ToolCall(
                        row.getString("id"),
                        row.getString("run_id"),
                        row.getString("name"),
                        row.getString("arguments"),
                        row.getString("status"),
                        row.getString("decision") == null
                                ? null
                                : Decision.of(row.getString("decision"))))
                .optional();
    }

    public void markWaiting(String id, String updatedAt) {
        db.sql("UPDATE tool_calls SET status = 'waiting_approval', updated_at = ? WHERE id = ?")
                .params(updatedAt, id)
                .update();
    }

    /** arguments 是最终执行的参数：批准时改过，就覆盖模型给的那份。 */
    public void recordDecision(String id, Decision decision, String arguments, String updatedAt) {
        db.sql("""
                UPDATE tool_calls SET decision = ?, status = ?, arguments = ?, updated_at = ?
                WHERE id = ?
                """)
                .params(decision.value(), decision == Decision.APPROVE ? "approved" : "rejected",
                        arguments, updatedAt, id)
                .update();
    }

    public void recordResult(String id, boolean succeeded, String result, String updatedAt) {
        db.sql("UPDATE tool_calls SET status = ?, result = ?, updated_at = ? WHERE id = ?")
                .params(succeeded ? "completed" : "failed", result, updatedAt, id)
                .update();
    }

    /** 任务被取消或因重启失败时，还没有结果的调用一并收尾，不留下「任务已结束、调用还在等确认」。 */
    public void closeUnfinished(String runId, String updatedAt) {
        db.sql("""
                UPDATE tool_calls SET status = 'failed', updated_at = ?
                WHERE run_id = ? AND status IN ('requested','waiting_approval','approved','rejected')
                """)
                .params(updatedAt, runId)
                .update();
    }
}
