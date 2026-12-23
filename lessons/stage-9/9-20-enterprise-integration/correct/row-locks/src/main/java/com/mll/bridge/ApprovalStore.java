package com.mll.bridge;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** 申请单表的读写。每个方法一条 SQL，自己不管事务，事务由调用它的服务决定。 */
@Repository
public class ApprovalStore {
    private final JdbcClient jdbc;

    ApprovalStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** 新增一张申请单。这个人用过这个幂等键时什么都不做，返回 false。 */
    public boolean insert(Approval approval, String idempotencyKey) {
        return jdbc.sql("""
                        insert into approvals (id, ticket_id, title, applicant, idempotency_key, status,
                          created_at, expires_at)
                        select ?, ?, ?, ?, ?, 'pending', ?, ?
                        on conflict do nothing returning id
                        """)
                .params(approval.id(), approval.ticketId(), approval.title(), approval.applicant(),
                        idempotencyKey, utc(approval.createdAt()), utc(approval.expiresAt()))
                .query(String.class).optional().isPresent();
    }

    public Optional<Approval> find(String id) {
        return jdbc.sql("select * from approvals where id = :id")
                .param("id", id)
                .query(ApprovalStore::map)
                .optional();
    }

    public Optional<Approval> findByKey(String applicant, String idempotencyKey) {
        return jdbc.sql("""
                        select * from approvals
                        where applicant = :applicant and idempotency_key = :key
                        """)
                .param("applicant", applicant)
                .param("key", idempotencyKey)
                .query(ApprovalStore::map)
                .optional();
    }

    /** 自己提交的；批准人能看到全部。新的在前，最多 100 张。 */
    public List<Approval> list(Caller caller) {
        return jdbc.sql("""
                        select * from approvals
                        where applicant = :name or :approver
                        order by created_at desc, id limit 100
                        """)
                .param("name", caller.name())
                .param("approver", caller.approver())
                .query(ApprovalStore::map)
                .list();
    }

    /** 只改还在等待、而且没过期的。改到了返回 true。 */
    public boolean decide(
            String id, Approval.Status status, String by, String reason, Instant now) {
        // 调用者已经锁住这一行，并且查过状态
        jdbc.sql("""
                        update approvals set status = ?, decided_by = ?, reason = ?, decided_at = ?,
                          sync_status = 'pending' where id = ?
                        """)
                .params(java.util.Arrays.asList(status.code(), by, reason, utc(now), id)).update();
        return true;
    }

    public Optional<Approval> lock(String id) {
        return jdbc.sql("select * from approvals where id = ? for update")
                .param(id).query(ApprovalStore::map).optional();
    }

    /** 把到期还没人处理的改成过期，返回它们的编号。 */
    public List<String> expire(Instant now) {
        List<String> due = jdbc.sql("select id from approvals where status = 'pending' and expires_at <= ? for update")
                .param(utc(now)).query(String.class).list();
        for (String id : due) jdbc.sql("update approvals set status = 'expired' where id = ?").param(id).update();
        return due;
    }

    /** 企业系统那边有了进展。序号不比已经应用的大，就是来晚了，什么都不改。 */
    public boolean apply(EnterpriseUpdate update) {
        Integer seen = jdbc.sql("select sync_seq from approvals where id = ? and decided_by is not null for update")
                .param(update.approvalId()).query(Integer.class).optional().orElse(null);
        if (seen == null || seen >= update.sequence()) return false;
        return jdbc.sql("update approvals set external_id = ?, sync_status = ?, sync_seq = ? where id = ?")
                .params(update.externalId(), update.status().code(), update.sequence(), update.approvalId())
                .update() > 0;
    }

    /** 发了几次都不成功。企业系统已经有回音的不改。 */
    public void syncFailed(String id) {
        jdbc.sql("""
                        update approvals set sync_status = 'failed'
                        where id = :id and sync_status = 'pending'
                        """)
                .param("id", id)
                .update();
    }

    /** JDBC 驱动认 OffsetDateTime，不认 Instant。 */
    static OffsetDateTime utc(Instant instant) {
        return instant.atOffset(ZoneOffset.UTC);
    }

    static Instant instant(ResultSet row, String column) throws SQLException {
        OffsetDateTime value = row.getObject(column, OffsetDateTime.class);
        return value == null ? null : value.toInstant();
    }

    private static Approval map(ResultSet row, int index) throws SQLException {
        return new Approval(
                row.getString("id"),
                row.getString("ticket_id"),
                row.getString("title"),
                row.getString("applicant"),
                Approval.Status.valueOf(row.getString("status").toUpperCase()),
                row.getString("reason"),
                row.getString("decided_by"),
                instant(row, "decided_at"),
                instant(row, "created_at"),
                instant(row, "expires_at"),
                row.getString("external_id"),
                Approval.SyncStatus.valueOf(row.getString("sync_status").toUpperCase()));
    }
}
