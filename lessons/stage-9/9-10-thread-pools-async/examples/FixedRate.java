import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/** scheduleAtFixedRate 按计划好的时间算，落下的几次会接连补上。 */
public class FixedRate {
    static void pause(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    public static void main(String[] args) {
        ScheduledExecutorService timer = Executors.newSingleThreadScheduledExecutor();
        // region rate
        AtomicInteger runs = new AtomicInteger();
        long begin = System.nanoTime();
        timer.scheduleAtFixedRate(() -> {
            int run = runs.incrementAndGet();
            long now = (System.nanoTime() - begin) / 1_000_000;
            System.out.println("第 " + run + " 次，第 " + now + " 毫秒开始");
            if (run == 1) pause(350); // 第一次卡了一下
        }, 0, 100, TimeUnit.MILLISECONDS);
        // endregion rate

        pause(550);
        timer.shutdownNow();
    }
}
