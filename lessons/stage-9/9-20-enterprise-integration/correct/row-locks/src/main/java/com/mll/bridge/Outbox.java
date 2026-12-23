package com.mll.bridge;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.sql.Types;
import java.time.Clock;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** 发件箱：等着告诉企业系统的事件。 */
@Repository
public class Outbox {
    /** 领到的一个事件。 */
    public record Delivery(long id, String eventId, String approvalId, String payload,
            int attempt, int failures, Instant createdAt) {}

    private final JdbcClient jdbc;
    private final ObjectMapper json;
    private final Clock clock;

    Outbox(JdbcClient jdbc, ObjectMapper json, Clock clock) {
        this.jdbc = jdbc;
        this.json = json;
        this.clock = clock;
    }

    /** 记下一个待发送的事件。要在改状态的那个事务里调用。 */
    public void append(Approval approval) {
        jdbc.sql("""
                        insert into outbox (event_id, approval_id, payload, created_at, next_attempt_at)
                        values (:eventId, :approvalId, :payload, :now, :now)
                        """)
                .param("eventId", "evt_" + UUID.randomUUID())
                .param("approvalId", approval.id())
                .param("payload", payload(approval))
                .param("now", ApprovalStore.utc(clock.instant()))
                .update();
    }

    private String payload(Approval approval) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("approvalId", approval.id());
        body.put("ticketId", approval.ticketId());
        body.put("title", approval.title());
        body.put("applicant", approval.applicant());
        body.put("decision", approval.status().name());
        body.put("decidedBy", approval.decidedBy());
        body.put("decidedAt", approval.decidedAt());
        try {
            return json.writeValueAsString(body);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }

    /** 先锁一行，再改它。两句话在一个事务里。平时和换一张时用两条不同的查询。 */
    @org.springframework.transaction.annotation.Transactional
    public Optional<Delivery> claim(Instant now, Instant leaseUntil, boolean rotate) {
        String order = rotate ? "next_attempt_at, id" : "id";
        var due = jdbc.sql("select * from outbox where status in ('pending', 'retry_wait') and next_attempt_at <= ?"
                        + " order by " + order + " limit 1 for update skip locked")
                .param(ApprovalStore.utc(now))
                .query((row, i) -> new Delivery(row.getLong("id"), row.getString("event_id"),
                        row.getString("approval_id"), row.getString("payload"), row.getInt("attempts") + 1,
                        row.getInt("failures") + 1, ApprovalStore.instant(row, "created_at")))
                .optional();
        due.ifPresent(one -> jdbc.sql("update outbox set attempts = ?, failures = ?, next_attempt_at = ?"
                        + " where id = ?")
                .params(one.attempt(), one.failures(), ApprovalStore.utc(leaseUntil), one.id()).update());
        return due;
    }

    /** 发成功了。 */
    public boolean delivered(Delivery delivery) {
        return settle(delivery, "delivered", null, null);
    }

    /** 这次没成功，到 at 再试。 */
    public boolean retryAt(Delivery delivery, Instant at, String error) {
        return settle(delivery, "retry_wait", at, error);
    }

    /** 不再自动重试，等人来看。 */
    public boolean dead(Delivery delivery, String error) {
        return settle(delivery, "dead_letter", null, error);
    }

    /** 只有最近一次领走它的人能写结果：次数对不上，说明已经被别人重新领走了。 */
    private boolean settle(Delivery delivery, String status, Instant next, String error) {
        return jdbc.sql("""
                        update outbox
                        set status = :status, last_error = :error, failures = :failures,
                            next_attempt_at = coalesce(:next, next_attempt_at)
                        where id = :id and attempts = :attempt
                          and status in ('pending', 'retry_wait')
                        """)
                .param("status", status)
                .param("error", error)
                .param("failures", delivery.failures())
                .param("next",
                        next == null ? null : ApprovalStore.utc(next),
                        Types.TIMESTAMP_WITH_TIMEZONE)
                .param("id", delivery.id())
                .param("attempt", delivery.attempt())
                .update() == 1;
    }
}
