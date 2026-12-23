package com.mll.bridge;

import java.time.Clock;
import java.time.Instant;
import java.util.List;
import org.slf4j.MDC;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** 谁在什么时候对哪张申请单做了什么。只追加，和它记录的那次修改写在同一个事务里。 */
@Repository
public class AuditLog {
    public static final String SYSTEM = "system";
    public static final String ENTERPRISE = "enterprise";

    public record Entry(
            String actor, String action, String detail, String requestId, Instant at) {}

    private final JdbcClient jdbc;
    private final Clock clock;

    AuditLog(JdbcClient jdbc, Clock clock) {
        this.jdbc = jdbc;
        this.clock = clock;
    }

    // region append
    public void append(String approvalId, String actor, String action, String detail) {
        jdbc.sql("""
                        insert into audit (approval_id, actor, action, detail, request_id, at)
                        values (:approvalId, :actor, :action, :detail, :requestId, :at)
                        """)
                .param("approvalId", approvalId)
                .param("actor", actor)
                .param("action", action)
                .param("detail", detail == null ? "" : detail)
                .param("requestId", MDC.get("requestId"))
                .param("at", ApprovalStore.utc(clock.instant()))
                .update();
    }
    // endregion append

    public List<Entry> of(String approvalId) {
        return jdbc.sql("select * from audit where approval_id = :id order by id")
                .param("id", approvalId)
                .query((row, index) -> new Entry(
                        row.getString("actor"),
                        row.getString("action"),
                        row.getString("detail"),
                        row.getString("request_id"),
                        ApprovalStore.instant(row, "at")))
                .list();
    }
}
