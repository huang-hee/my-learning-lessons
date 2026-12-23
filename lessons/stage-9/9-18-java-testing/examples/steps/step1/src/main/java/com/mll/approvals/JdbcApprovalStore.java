package com.mll.approvals;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
public class JdbcApprovalStore implements ApprovalStore {
    private final JdbcClient jdbc;

    public JdbcApprovalStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public void insert(Approval approval) {
        jdbc.sql("""
                        insert into approvals (id, run_id, owner_id, tool, status, expires_at)
                        values (?, ?, ?, ?, ?, ?)
                        """)
                .params(
                        approval.id(),
                        approval.runId(),
                        approval.ownerId(),
                        approval.tool(),
                        approval.status().name(),
                        approval.expiresAt().atOffset(ZoneOffset.UTC))
                .update();
    }

    @Override
    public Optional<Approval> find(String id) {
        return jdbc.sql("select * from approvals where id = ?")
                .param(id)
                .query(JdbcApprovalStore::map)
                .optional();
    }

    // region decide
    @Override
    public boolean decide(String id, Approval.Status status) {
        int changed = jdbc.sql("""
                        update approvals set status = ?
                        where id = ? and status = 'PENDING'
                        """)
                .params(status.name(), id)
                .update();
        return changed == 1;
    }
    // endregion decide

    // region pending
    @Override
    public List<Approval> pending(String ownerId, Instant now) {
        return jdbc.sql("""
                        select * from approvals
                        where owner_id = ? and status = 'PENDING' and expires_at > ?
                        order by expires_at
                        """)
                .params(ownerId, now.atOffset(ZoneOffset.UTC))
                .query(JdbcApprovalStore::map)
                .list();
    }
    // endregion pending

    private static Approval map(ResultSet row, int index) throws SQLException {
        return new Approval(
                row.getString("id"),
                row.getString("run_id"),
                row.getString("owner_id"),
                row.getString("tool"),
                Approval.Status.valueOf(row.getString("status")),
                row.getObject("expires_at", OffsetDateTime.class).toInstant());
    }
}
