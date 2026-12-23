package demo;

import static demo.Services.STREAMS;

import java.time.Duration;
import java.util.List;
import java.util.Map;
import org.springframework.data.domain.Range;
import org.springframework.data.redis.connection.stream.MapRecord;
import org.springframework.data.redis.connection.stream.PendingMessage;
import org.springframework.data.redis.connection.stream.ReadOffset;

/** 认领别人领走以后没有动静的消息。 */
public class Claiming {
    public static void main(String[] args) throws Exception {
        STREAMS.add("demo", Map.of("event", "e1"));
        STREAMS.createGroup("demo", ReadOffset.from("0"), "group");
        // region claim
        FirstStream.read("甲", 1);
        System.out.println("甲领走一条以后不见了");
        var fresh = FirstStream.read("乙", 1);
        System.out.println("乙领新消息：" + FirstStream.events(fresh));

        System.out.println("乙马上认领：" + claim("乙"));
        Thread.sleep(600);
        System.out.println("600 毫秒以后，丙和丁都来认领");
        System.out.println("  丙：" + claim("丙"));
        System.out.println("  丁：" + claim("丁"));
        FirstStream.pending();
        // endregion claim
        System.exit(0);
    }

    // region claim-idle
    /** 只认领空闲了 500 毫秒以上的。 */
    static List<String> claim(String name) {
        PendingMessage oldest =
                STREAMS.pending("demo", "group", Range.unbounded(), 1).get(0);
        List<MapRecord<String, String, String>> claimed = STREAMS.claim(
                "demo", "group", name, Duration.ofMillis(500), oldest.getId());
        return FirstStream.events(claimed);
    }
    // endregion claim-idle
}
