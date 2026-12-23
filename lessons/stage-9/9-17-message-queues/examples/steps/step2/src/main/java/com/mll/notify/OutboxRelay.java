package com.mll.notify;

// region imports
import java.util.List;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
// endregion imports

/** 把发件箱里的事件转发到 Redis。 */
@Component
public class OutboxRelay {
    private final JdbcClient jdbc;
    private final StringRedisTemplate redis;
    private final Partitions partitions;
    private final NotifySettings settings;

    public OutboxRelay(
            JdbcClient jdbc,
            StringRedisTemplate redis,
            Partitions partitions,
            NotifySettings settings) {
        this.jdbc = jdbc;
        this.redis = redis;
        this.partitions = partitions;
        this.settings = settings;
    }

    // region relay
    /** 按写入的顺序转发一批还没发的事件，返回这次发了几条。 */
    @Transactional
    public int relay() {
        List<NotifyEvent> events = jdbc.sql("""
                        select event_id as id, session_id, user_id, type, detail
                        from outbox where sent_at is null
                        order by outbox.id limit :batch
                        for update
                        """)
                .param("batch", settings.relayBatch())
                .query(NotifyEvent.class)
                .list();
        for (NotifyEvent event : events) {
            redis.opsForStream()
                    .add(partitions.streamOf(event.sessionId()), event.toFields());
            jdbc.sql("update outbox set sent_at = now() where event_id = :id")
                    .param("id", event.id())
                    .update();
        }
        return events.size();
    }
    // endregion relay
}
