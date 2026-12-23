package com.mll.bridge;

// region imports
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
// endregion imports

/** 发件箱：等着告诉企业系统的事件。 */
@Repository
public class Outbox {
    /** 领到的一个事件。attempt 是第几次发送，从 1 开始；failures 是计了几次失败，连这一次也先算上。 */
    public record Delivery(
            long id,
            String eventId,
            String approvalId,
            String payload,
            int attempt,
            int failures,
            Instant createdAt) {

        /** 这一次不计。 */
        Delivery forgive() {
            return new Delivery(
                    id, eventId, approvalId, payload, attempt, failures - 1, createdAt);
        }
    }

    private final JdbcClient jdbc;
    private final ObjectMapper json;
    private final Clock clock;

    Outbox(JdbcClient jdbc, ObjectMapper json, Clock clock) {
        this.jdbc = jdbc;
        this.json = json;
        this.clock = clock;
    }

    // region append
    /** 记下一个待发送的事件。要在改状态的那个事务里调用。 */
    public void append(Approval approval) {
        jdbc.sql("""
                        insert into outbox (
                          event_id, approval_id, payload, created_at, next_attempt_at)
                        values (:eventId, :approvalId, :payload, :now, :now)
                        """)
                .param("eventId", "evt_" + UUID.randomUUID())
                .param("approvalId", approval.id())
                .param("payload", payload(approval))
                .param("now", ApprovalStore.utc(clock.instant()))
                .update();
    }
    // endregion append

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

    // region claim
    /**
     * 领一个到期的事件。领走以后到 leaseUntil 之前别人领不到；
     * 领走的进程中途退出，过了这个时间会被重新领到。
     * 失败先记上一次，写结局时再改，这样进程退出、没机会写结局的也计上了。
     * 平时先领最早的；rotate 为 true 时领最久没试过的那个。
     */
    public Optional<Delivery> claim(
            Instant now, Instant leaseUntil, boolean rotate) {
        return jdbc.sql("""
                        update outbox
                        set attempts = attempts + 1, failures = failures + 1,
                            next_attempt_at = :leaseUntil
                        where id = (
                          select id from outbox
                          where status in ('pending', 'retry_wait')
                            and next_attempt_at <= :now
                          order by
                            case when :rotate then next_attempt_at end, id
                          limit 1
                          for update skip locked)
                        returning id, event_id, approval_id, payload,
                          attempts as attempt, failures, created_at
                        """)
                .param("rotate", rotate)
                .param("now", ApprovalStore.utc(now))
                .param("leaseUntil", ApprovalStore.utc(leaseUntil))
                .query(Delivery.class)
                .optional();
    }
    // endregion claim

    // region settle
    /** 发成功了。 */
    public boolean delivered(Delivery delivery) {
        return settle(delivery.forgive(), "delivered", null, null);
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
                        set status = :status, last_error = :error,
                            failures = :failures,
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
    // endregion settle
}
