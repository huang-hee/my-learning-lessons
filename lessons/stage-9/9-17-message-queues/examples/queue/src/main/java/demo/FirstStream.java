package demo;

import static demo.Services.STREAMS;

import java.util.List;
import java.util.Map;
import org.springframework.data.domain.Range;
import org.springframework.data.redis.connection.stream.Consumer;
import org.springframework.data.redis.connection.stream.MapRecord;
import org.springframework.data.redis.connection.stream.ReadOffset;
import org.springframework.data.redis.connection.stream.StreamOffset;
import org.springframework.data.redis.connection.stream.StreamReadOptions;

/** 流、消费组、待确认列表。 */
public class FirstStream {
    // region read
    /** 以 name 的身份从消费组里领，最多 count 条。">" 表示还没交给过任何人的。 */
    static List<MapRecord<String, String, String>> read(String name, int count) {
        return STREAMS.read(
                Consumer.from("group", name),
                StreamReadOptions.empty().count(count),
                StreamOffset.create("demo", ReadOffset.lastConsumed()));
    }
    // endregion read

    public static void main(String[] args) {
        // region tour
        for (int i = 1; i <= 4; i++) {
            STREAMS.add("demo", Map.of("event", "e" + i));
        }
        STREAMS.createGroup("demo", ReadOffset.from("0"), "group");

        var first = read("甲", 1);
        System.out.println("甲领到 " + events(first));
        System.out.println("乙领到 " + events(read("乙", 2)));
        pending();

        STREAMS.acknowledge("group", first.get(0));
        System.out.println("甲确认了 " + events(first));
        pending();
        System.out.println("流里还有 " + STREAMS.size("demo") + " 条");
        // endregion tour

        // region latest
        STREAMS.createGroup("demo", "late");
        var late = STREAMS.read(
                Consumer.from("late", "丙"),
                StreamOffset.create("demo", ReadOffset.lastConsumed()));
        System.out.println("新建的消费组 late 领到 " + events(late));
        // endregion latest
        System.exit(0);
    }

    // region pending
    static void pending() {
        STREAMS.pending("demo", "group", Range.unbounded(), 10)
                .forEach(message -> System.out.println("  待确认 " + message.getId()
                        + "，在 " + message.getConsumerName()
                        + " 手里，领走过 " + message.getTotalDeliveryCount() + " 次"));
    }
    // endregion pending

    static List<String> events(List<MapRecord<String, String, String>> messages) {
        return messages.stream().map(message -> message.getValue().get("event")).toList();
    }
}
