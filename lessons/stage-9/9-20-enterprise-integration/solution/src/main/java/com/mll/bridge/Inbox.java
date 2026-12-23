package com.mll.bridge;

// region imports
import java.time.Clock;
import java.util.Optional;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
// endregion imports

/** 收件箱：收到过的每一个回调。 */
@Repository
public class Inbox {
    private static final String COLUMNS =
            "event_id, approval_id, external_id, status, sequence";

    private final JdbcClient jdbc;
    private final Clock clock;

    Inbox(JdbcClient jdbc, Clock clock) {
        this.jdbc = jdbc;
        this.clock = clock;
    }

    // region save
    /** 第一次收到返回 true，重放返回 false，同一个编号换了内容抛出 409。 */
    public boolean save(EnterpriseEvent event) {
        int inserted = jdbc.sql("""
                        insert into inbox (
                          event_id, approval_id, external_id, status, sequence,
                          received_at)
                        values (
                          :eventId, :approvalId, :externalId, :status, :sequence,
                          :now)
                        on conflict (event_id) do nothing
                        """)
                .param("eventId", event.eventId())
                .param("approvalId", event.approvalId())
                .param("externalId", event.externalId())
                .param("status", event.status().name())
                .param("sequence", event.sequence())
                .param("now", ApprovalStore.utc(clock.instant()))
                .update();
        if (inserted == 1) return true;
        if (!find(event.eventId()).equals(event)) {
            throw new ApiException(HttpStatus.CONFLICT, "event_id_conflict",
                    "这个事件编号已经收到过，内容不一样");
        }
        return false;
    }
    // endregion save

    private EnterpriseEvent find(String eventId) {
        return jdbc.sql("select " + COLUMNS + " from inbox where event_id = :id")
                .param("id", eventId)
                .query(EnterpriseEvent.class)
                .single();
    }

    // region next
    /** 取最早收到、还没处理的一个，锁住它直到事务结束。 */
    public Optional<EnterpriseEvent> lockNext() {
        return jdbc.sql("select " + COLUMNS + """
                         from inbox
                        where processed_at is null
                        order by received_at, event_id limit 1
                        for update skip locked
                        """)
                .query(EnterpriseEvent.class)
                .optional();
    }

    public void finish(String eventId, String outcome) {
        jdbc.sql("""
                        update inbox set processed_at = :now, outcome = :outcome
                        where event_id = :id
                        """)
                .param("now", ApprovalStore.utc(clock.instant()))
                .param("outcome", outcome)
                .param("id", eventId)
                .update();
    }
    // endregion next
}
