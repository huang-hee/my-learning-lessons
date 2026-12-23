package demo;

import static demo.Services.STREAMS;

import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import org.springframework.data.redis.connection.stream.Consumer;
import org.springframework.data.redis.connection.stream.ReadOffset;
import org.springframework.data.redis.connection.stream.StreamOffset;
import org.springframework.data.redis.connection.stream.StreamReadOptions;

/** 两个消费者领同一个流，同一个会话的先后就保不住了；按会话分到不同的流里就可以。 */
public class KeyOrder {
    /** 每个会话的事件，按处理完的先后。 */
    private static final Map<String, List<String>> DONE = new ConcurrentHashMap<>();

    public static void main(String[] args) throws Exception {
        // region shared
        System.out.println("一个流，两个消费者一起领");
        send("shared", "shared");
        run(consumer("shared", "甲"), consumer("shared", "乙"));
        // endregion shared

        // region partitioned
        System.out.println("两个流，按会话分，各有一个消费者");
        send("part-0", "part-1");
        run(consumer("part-0", "甲"), consumer("part-1", "乙"));
        // endregion partitioned
        System.exit(0);
    }

    /** 两个会话各三件事，交错着发。 */
    private static void send(String weekly, String travel) {
        for (String event : List.of("开始", "等审批", "完成")) {
            STREAMS.add(weekly, Map.of("session", "周报", "event", event));
            STREAMS.add(travel, Map.of("session", "旅行", "event", event));
        }
        for (String stream : List.of(weekly, travel)) {
            if (STREAMS.groups(stream).isEmpty()) {
                STREAMS.createGroup(stream, ReadOffset.from("0"), "group");
            }
        }
    }

    // region consumer
    private static Thread consumer(String stream, String name) {
        return new Thread(() -> {
            while (true) {
                var messages = STREAMS.read(
                        Consumer.from("group", name),
                        StreamReadOptions.empty().count(1),
                        StreamOffset.create(stream, ReadOffset.lastConsumed()));
                if (messages.isEmpty()) return;
                var fields = messages.get(0).getValue();
                handle(fields.get("session"), fields.get("event"));
                STREAMS.acknowledge("group", messages.get(0));
            }
        });
    }

    private static void handle(String session, String event) {
        // 其中一件做得慢
        sleep(session.equals("周报") && event.equals("等审批") ? 200 : 20);
        DONE.computeIfAbsent(session, key -> new CopyOnWriteArrayList<>())
                .add(event);
    }
    // endregion consumer

    private static void run(Thread... consumers) throws InterruptedException {
        DONE.clear();
        for (Thread one : consumers) one.start();
        for (Thread one : consumers) one.join();
        System.out.println("  周报 " + DONE.get("周报"));
        System.out.println("  旅行 " + DONE.get("旅行"));
    }

    private static void sleep(long millis) {
        try {
            Thread.sleep(millis);
        } catch (InterruptedException e) {
            throw new IllegalStateException(e);
        }
    }
}
