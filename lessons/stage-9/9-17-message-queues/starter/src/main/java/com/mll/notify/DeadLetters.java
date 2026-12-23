package com.mll.notify;

import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import org.springframework.data.domain.Range;
import org.springframework.data.redis.connection.stream.MapRecord;
import org.springframework.data.redis.core.StreamOperations;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;

/** 死信：处理了几次都不成功的消息，存在单独的一个流里，等人来看。 */
@Component
public class DeadLetters {
    /** id 是它在死信流里的编号，fields 是原来那条消息的全部字段。 */
    public record DeadLetter(
            String id,
            String stream,
            String reason,
            long attempts,
            Map<String, String> fields) {}

    private static final String STREAM = "dead.stream";
    private static final String REASON = "dead.reason";
    private static final String ATTEMPTS = "dead.attempts";

    private final StreamOperations<String, String, String> streams;

    public DeadLetters(StringRedisTemplate redis) {
        this.streams = redis.opsForStream();
    }

    /** 记下原来的字段、来自哪个流、为什么失败、处理过几次。 */
    public void add(
            String stream,
            Map<String, String> fields,
            String reason,
            long attempts) {
        throw new UnsupportedOperationException("TODO 第 3 步");
    }

    public List<DeadLetter> list() {
        return streams.range(Partitions.DEAD, Range.unbounded()).stream()
                .map(DeadLetters::parse)
                .toList();
    }

    private static DeadLetter parse(MapRecord<String, String, String> entry) {
        Map<String, String> fields = new TreeMap<>(entry.getValue());
        return new DeadLetter(
                entry.getId().getValue(),
                fields.remove(STREAM),
                fields.remove(REASON),
                Long.parseLong(fields.remove(ATTEMPTS)),
                fields);
    }

    /** 把一条死信放回它原来的流。没有这条时返回 false。 */
    public boolean replay(String id) {
        throw new UnsupportedOperationException("TODO 第 3 步");
    }
}
