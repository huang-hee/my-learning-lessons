package com.mll.notify;

// region imports
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
// endregion imports

/** 运行的状态。 */
@Service
public class RunService {
    private final JdbcClient jdbc;

    public RunService(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    // region finish
    private record Run(String sessionId, String userId) {}

    /**
     * 把正在执行的运行改成 status（succeeded 或 failed），并通知用户。
     * 运行不存在或已经结束时抛出 IllegalStateException。
     */
    @Transactional
    public void finish(String runId, String status, String detail) {
        Run run = jdbc.sql("""
                        update runs set status = :status
                        where id = :id and status = 'running'
                        returning session_id, user_id
                        """)
                .param("status", status)
                .param("id", runId)
                .query(Run.class)
                .optional()
                .orElseThrow(() -> new IllegalStateException(
                        "运行 " + runId + " 不存在或已经结束"));
        jdbc.sql("""
                        insert into outbox
                          (event_id, session_id, user_id, type, detail)
                        values (:eventId, :sessionId, :userId, :type, :detail)
                        """)
                .param("eventId", UUID.randomUUID().toString())
                .param("sessionId", run.sessionId())
                .param("userId", run.userId())
                .param("type", "run." + status)
                .param("detail", detail)
                .update();
    }
    // endregion finish
}
