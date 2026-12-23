import java.time.Duration;
import java.util.ArrayList;
import java.util.List;

/** 打印虚拟线程睡着前后挂在哪个载体线程上。 */
public class Mounting {
    static final Duration ONE_SECOND = Duration.ofSeconds(1);

    public static void main(String[] args) throws Exception {
        // region mount
        List<Thread> threads = new ArrayList<>();
        for (int i = 1; i <= 4; i++) {
            int id = i;
            threads.add(Thread.startVirtualThread(() -> {
                String before = carrier();
                pause(Duration.ofMillis(50 * id)); // 让出载体线程
                System.out.println(
                        "任务 " + id + "  睡之前在 " + before
                                + "，醒来在 " + carrier());
            }));
        }
        // endregion mount
        for (Thread thread : threads) thread.join();

        // region many
        long begin = System.nanoTime();
        threads.clear();
        for (int i = 0; i < 10_000; i++) {
            threads.add(Thread.startVirtualThread(() -> pause(ONE_SECOND)));
        }
        for (Thread thread : threads) thread.join();
        long millis = (System.nanoTime() - begin) / 1_000_000;
        // endregion many
        long carriers =
                Thread.getAllStackTraces().keySet().stream()
                        .filter(thread -> thread.getName().startsWith("ForkJoinPool-1-worker"))
                        .count();
        System.out.println(
                "一万个虚拟线程各睡 1 秒，全部结束用了 " + millis
                        + " 毫秒，载体线程 " + carriers + " 个");
    }

    /** 虚拟线程的 toString 末尾带着它所在的载体线程。 */
    static String carrier() {
        String text = Thread.currentThread().toString();
        return text.substring(text.indexOf("worker-"));
    }

    static void pause(Duration time) {
        try {
            Thread.sleep(time);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
}
