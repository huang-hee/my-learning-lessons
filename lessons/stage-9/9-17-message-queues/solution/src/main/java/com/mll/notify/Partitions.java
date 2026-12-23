package com.mll.notify;

import java.util.List;
import java.util.stream.IntStream;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.connection.stream.ReadOffset;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;

/** 分区的名字，以及一个会话归哪个分区。每个分区是一个 Redis 流。 */
@Component
public class Partitions {
    /** 消费组的名字。 */
    public static final String GROUP = "notifier";
    /** 死信单独放在一个流里。 */
    public static final String DEAD = "notify:dead";

    private final int count;

    public Partitions(NotifySettings settings, StringRedisTemplate redis) {
        this.count = settings.partitions();
        for (String stream : all()) createGroup(redis, stream);
    }

    // region stream-of
    /** 同一个会话的事件总是进同一个流。 */
    public String streamOf(String sessionId) {
        return name(Math.floorMod(sessionId.hashCode(), count));
    }
    // endregion stream-of

    public String name(int partition) {
        return "notify:" + partition;
    }

    public List<String> all() {
        return IntStream.range(0, count).mapToObj(this::name).toList();
    }

    // region create-group
    /** 从流的开头建消费组，流不存在时一起建出来。已经有这个组时什么也不做。 */
    private static void createGroup(StringRedisTemplate redis, String stream) {
        try {
            redis.opsForStream().createGroup(stream, ReadOffset.from("0"), GROUP);
        } catch (DataAccessException e) {
            String reason = String.valueOf(e.getMostSpecificCause().getMessage());
            if (!reason.contains("BUSYGROUP")) throw e;
        }
    }
    // endregion create-group
}
