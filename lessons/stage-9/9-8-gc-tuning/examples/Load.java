import java.lang.management.GarbageCollectorMXBean;
import java.lang.management.ManagementFactory;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/** 固定的负载：常驻约 45 MB 会话数据，处理 20 万个请求，报告耗时和停顿。 */
public class Load {
    record Message(String role, String text) {}

    static final int SESSIONS = 5_000;
    static final int REQUESTS = 200_000;
    static final List<List<Message>> SESSION_DATA = new ArrayList<>();

    static List<Message> newSession(int id) {
        List<Message> messages = new ArrayList<>(100);
        for (int i = 0; i < 100; i++) messages.add(new Message("user", id + "-" + i + "，你好"));
        return messages;
    }

    // region render
    static String render(String[] messages, boolean wasteful) {
        if (wasteful) {
            String text = "";
            for (String message : messages) text += message + "\n";
            return text;
        }
        var text = new StringBuilder();
        for (String message : messages) text.append(message).append('\n');
        return text.toString();
    }
    // endregion render

    // region handle
    /** 一个请求：换掉一个会话，再把 100 条消息拼成一段文字。 */
    static int handle(int request, String[] messages, boolean wasteful) {
        SESSION_DATA.set(request % SESSIONS, newSession(request));
        return render(messages, wasteful).length();
    }
    // endregion handle

    public static void main(String[] args) {
        boolean wasteful = args.length > 0 && args[0].equals("concat");
        for (int i = 0; i < SESSIONS; i++) SESSION_DATA.add(newSession(i));
        String[] messages = new String[100];
        for (int i = 0; i < messages.length; i++) messages[i] = i + "x".repeat(80);

        long[] micros = new long[REQUESTS];
        long total = 0;
        long start = System.nanoTime();
        for (int i = 0; i < REQUESTS; i++) {
            long begin = System.nanoTime();
            total += handle(i, messages, wasteful);
            micros[i] = (System.nanoTime() - begin) / 1000;
        }
        double seconds = (System.nanoTime() - start) / 1e9;
        report(seconds, micros, total);
    }

    private static void report(double seconds, long[] micros, long total) {
        long pauses = 0;
        long pauseMillis = 0;
        for (GarbageCollectorMXBean gc : ManagementFactory.getGarbageCollectorMXBeans()) {
            if (gc.getName().contains("Cycles") || gc.getName().contains("Concurrent")) continue;
            pauses += gc.getCollectionCount();
            pauseMillis += gc.getCollectionTime();
        }
        var threads = (com.sun.management.ThreadMXBean) ManagementFactory.getThreadMXBean();
        long allocated = threads.getCurrentThreadAllocatedBytes() / 1024 / 1024;
        Arrays.sort(micros);
        System.out.printf(
                "用时 %.2f 秒，分配 %d MB，停顿 %d 次共 %d 毫秒，"
                        + "请求耗时 p50 %d、p99 %d、p99.9 %d、最长 %d 微秒%n",
                seconds,
                allocated,
                pauses,
                pauseMillis,
                micros[REQUESTS / 2],
                micros[REQUESTS / 100 * 99],
                micros[REQUESTS / 1000 * 999],
                micros[REQUESTS - 1]);
        if (total == 0) System.out.println("没有输出");
    }
}
