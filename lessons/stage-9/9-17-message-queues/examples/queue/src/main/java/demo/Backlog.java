package demo;

import static demo.Services.STREAMS;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.stream.IntStream;
import org.springframework.data.redis.connection.stream.Consumer;
import org.springframework.data.redis.connection.stream.ReadOffset;
import org.springframework.data.redis.connection.stream.StreamOffset;
import org.springframework.data.redis.connection.stream.StreamReadOptions;

/** 积压了 800 条，每条要 5 毫秒。加消费者能快多少？ */
public class Backlog {
    private static final int PARTITIONS = 4;
    private static final int PER_PARTITION = 200;

    public static void main(String[] args) throws Exception {
        for (int consumers : new int[] {1, 2, 4, 8}) {
            fill(consumers);
            String before = lag(consumers);
            long start = System.nanoTime();
            List<Thread> threads = new ArrayList<>();
            for (int i = 0; i < consumers; i++) threads.add(new Thread(consumer(consumers, i)));
            threads.forEach(Thread::start);
            Thread.sleep(300);
            String middle = lag(consumers);
            for (Thread thread : threads) thread.join();
            System.out.printf(
                    "%d 个消费者：%d 毫秒，开始时积压 %s，0.3 秒后 %s%n",
                    consumers, (System.nanoTime() - start) / 1_000_000, before, middle);
        }
        System.exit(0);
    }

    // region consumer
    /** 第 index 个消费者管第 index、index + consumers……个分区，多出来的没得管。 */
    private static Runnable consumer(int consumers, int index) {
        return () -> {
            for (int p = index; p < PARTITIONS; p += consumers) {
                while (handleOne(name(consumers, p), "c" + index)) {}
            }
        };
    }
    // endregion consumer

    private static boolean handleOne(String stream, String name) {
        var messages = STREAMS.read(
                Consumer.from("group", name),
                StreamReadOptions.empty().count(1),
                StreamOffset.create(stream, ReadOffset.lastConsumed()));
        if (messages.isEmpty()) return false;
        try {
            Thread.sleep(5);
        } catch (InterruptedException e) {
            throw new IllegalStateException(e);
        }
        STREAMS.acknowledge("group", messages.get(0));
        return true;
    }

    // region lag
    /** 还没交给任何消费者的条数，每个分区一个。 */
    private static List<Object> lagOf(int round) {
        return IntStream.range(0, PARTITIONS)
                .mapToObj(p -> STREAMS.groups(name(round, p)).get(0))
                .map(group -> group.getRaw().get("lag"))
                .toList();
    }
    // endregion lag

    private static String lag(int round) {
        return lagOf(round).toString();
    }

    private static String name(int round, int partition) {
        return "round-" + round + ":" + partition;
    }

    private static void fill(int round) {
        for (int p = 0; p < PARTITIONS; p++) {
            for (int i = 0; i < PER_PARTITION; i++) STREAMS.add(name(round, p), Map.of("i", "" + i));
            STREAMS.createGroup(name(round, p), ReadOffset.from("0"), "group");
        }
    }
}
