package com.mll.notify;

// region imports
import java.time.Duration;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.io.ClassPathResource;
import org.springframework.data.domain.Range;
import org.springframework.data.redis.connection.stream.MapRecord;
import org.springframework.data.redis.connection.stream.PendingMessage;
import org.springframework.data.redis.connection.stream.PendingMessages;
import org.springframework.data.redis.core.StreamOperations;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.RedisScript;
import org.springframework.stereotype.Component;
// endregion imports

/** 从分区里取消息来处理。每个分区由一个线程反复调用 poll。 */
@Component
public class NotificationConsumer {
    private static final Logger log = LoggerFactory.getLogger(NotificationConsumer.class);
    private static final RedisScript<String> READ_NEXT =
            RedisScript.of(new ClassPathResource("read-next.lua"), String.class);

    private final StringRedisTemplate redis;
    private final StreamOperations<String, String, String> streams;
    private final Partitions partitions;
    private final NotificationHandler handler;
    private final DeadLetters deadLetters;
    private final NotifySettings settings;

    public NotificationConsumer(
            StringRedisTemplate redis,
            Partitions partitions,
            NotificationHandler handler,
            DeadLetters deadLetters,
            NotifySettings settings) {
        this.redis = redis;
        this.streams = redis.opsForStream();
        this.partitions = partitions;
        this.handler = handler;
        this.deadLetters = deadLetters;
        this.settings = settings;
    }

    // region poll
    /** 处理这个分区里最靠前的一条。这一次没有事可做时返回 false。 */
    public boolean poll(int partition) {
        String stream = partitions.name(partition);
        PendingMessages pending =
                streams.pending(stream, Partitions.GROUP, Range.unbounded(), 1);
        if (pending.isEmpty()) return readNext(stream);

        PendingMessage oldest = pending.get(0);
        Duration idle = oldest.getElapsedTimeSinceLastDelivery();
        // 有人正在处理，或者还没到重试的时间
        if (idle.compareTo(settings.claimAfter()) < 0) return false;
        return takeOver(stream, oldest);
    }
    // endregion poll

    // region read-next
    private boolean readNext(String stream) {
        String id = redis.execute(
                READ_NEXT, List.of(stream), Partitions.GROUP, settings.consumer());
        if (id == null) return false;
        streams.range(stream, Range.closed(id, id))
                .forEach(message -> process(stream, message, 1));
        return true;
    }
    // endregion read-next

    // region take-over
    /** 认领太久没有动静的消息。被别人先认领走时，claim 返回空的。 */
    private boolean takeOver(String stream, PendingMessage oldest) {
        List<MapRecord<String, String, String>> claimed = streams.claim(
                stream,
                Partitions.GROUP,
                settings.consumer(),
                settings.claimAfter(),
                oldest.getId());
        long tried = oldest.getTotalDeliveryCount();
        claimed.forEach(message -> process(stream, message, tried + 1));
        return !claimed.isEmpty();
    }
    // endregion take-over

    // region process
    private void process(
            String stream,
            MapRecord<String, String, String> message,
            long attempt) {
        handler.handle(NotifyEvent.fromFields(message.getValue()));
        streams.acknowledge(stream, Partitions.GROUP, message.getId());
    }
    // endregion process
}
