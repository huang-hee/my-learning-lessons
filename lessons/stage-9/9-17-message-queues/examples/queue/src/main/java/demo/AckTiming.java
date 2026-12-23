package demo;

import static demo.Services.JDBC;
import static demo.Services.STREAMS;

import java.time.Duration;
import java.util.Map;
import org.springframework.data.domain.Range;
import org.springframework.data.redis.connection.stream.Consumer;
import org.springframework.data.redis.connection.stream.MapRecord;
import org.springframework.data.redis.connection.stream.ReadOffset;
import org.springframework.data.redis.connection.stream.StreamOffset;

/** 同样是死在两步之间，先确认会丢，后确认会重复。 */
public class AckTiming {
    // region consumers
    /** 先确认，再处理。 */
    static void ackFirst(MapRecord<String, String, String> message, boolean die) {
        STREAMS.acknowledge("group", message);
        if (die) Runtime.getRuntime().halt(1);
        notifyUser(message);
    }

    /** 先处理，再确认。 */
    static void ackLast(MapRecord<String, String, String> message, boolean die) {
        notifyUser(message);
        if (die) Runtime.getRuntime().halt(1);
        STREAMS.acknowledge("group", message);
    }
    // endregion consumers

    static void notifyUser(MapRecord<String, String, String> message) {
        JDBC.sql("insert into notifications values (?)")
                .param(message.getValue().get("event"))
                .update();
    }

    static void handle(String mode, MapRecord<String, String, String> message, boolean die) {
        if (mode.equals("先确认")) ackFirst(message, die);
        else ackLast(message, die);
    }

    public static void main(String[] args) throws Exception {
        if (args.length > 0) {
            // 子进程：领一条，处理到一半就退出
            var messages = STREAMS.read(
                    Consumer.from("group", "子进程"),
                    StreamOffset.create(args[0], ReadOffset.lastConsumed()));
            handle(args[0], messages.get(0), true);
        }
        JDBC.sql("create table notifications (event text)").update();
        for (String mode : new String[] {"先确认", "后确认"}) play(mode);
        System.exit(0);
    }

    private static void play(String mode) throws Exception {
        JDBC.sql("delete from notifications").update();
        STREAMS.add(mode, Map.of("event", "e1"));
        STREAMS.createGroup(mode, ReadOffset.from("0"), "group");
        int code = new ProcessBuilder(
                        "java", "-cp", System.getProperty("java.class.path"), "demo.AckTiming", mode)
                .inheritIO()
                .start()
                .waitFor();
        System.out.println(mode + "：进程在两步之间退出了，退出码 " + code);
        System.out.println("  通知 " + count() + " 条");

        // region take-over
        var left = STREAMS.pending(mode, "group", Range.unbounded(), 10);
        System.out.println("  待确认列表里有 " + left.size() + " 条");
        left.forEach(one -> STREAMS
                .claim(mode, "group", "接手的进程", Duration.ZERO, one.getId())
                .forEach(message -> handle(mode, message, false)));
        // endregion take-over
        System.out.println("  另一个进程接手以后，通知 " + count() + " 条");
    }

    private static long count() {
        return JDBC.sql("select count(*) from notifications").query(Long.class).single();
    }
}
