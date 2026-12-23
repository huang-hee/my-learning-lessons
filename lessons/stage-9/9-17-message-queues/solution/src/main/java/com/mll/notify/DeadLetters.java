package com.mll.notify;

// region imports
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import org.springframework.data.domain.Range;
import org.springframework.data.redis.connection.stream.MapRecord;
import org.springframework.data.redis.core.StreamOperations;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;
// endregion imports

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

    // region add
    /** 记下原来的字段、来自哪个流、为什么失败、处理过几次。 */
    public void add(
            String stream,
            Map<String, String> fields,
            String reason,
            long attempts) {
        Map<String, String> entry = new TreeMap<>(fields);
        entry.put(STREAM, stream);
        entry.put(REASON, String.valueOf(reason));
        entry.put(ATTEMPTS, String.valueOf(attempts));
        streams.add(Partitions.DEAD, entry);
    }
    // endregion add

    // region list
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
    // endregion list

    // region replay
    /** 把一条死信放回它原来的流。没有这条时返回 false。 */
    public boolean replay(String id) {
        for (DeadLetter letter : list()) {
            if (!letter.id().equals(id)) continue;
            streams.add(letter.stream(), letter.fields());
            streams.delete(Partitions.DEAD, id);
            return true;
        }
        return false;
    }
    // endregion replay
}
