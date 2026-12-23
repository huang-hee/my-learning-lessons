import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/** 定时任务：抛一次异常，后面就再也不执行。 */
public class Scheduled {
    public static void main(String[] args) throws InterruptedException {
        ScheduledExecutorService timer = Executors.newSingleThreadScheduledExecutor();
        // region silent
        AtomicInteger runs = new AtomicInteger();
        timer.scheduleWithFixedDelay(() -> {
            int run = runs.incrementAndGet();
            System.out.println("第 " + run + " 次清理");
            if (run == 2) throw new IllegalStateException("数据库断了一下");
        }, 0, 50, TimeUnit.MILLISECONDS);
        Thread.sleep(500);
        System.out.println("半秒过去，一共执行了 " + runs + " 次");
        // endregion silent

        // region guarded
        AtomicInteger guarded = new AtomicInteger();
        timer.scheduleWithFixedDelay(() -> {
            try {
                if (guarded.incrementAndGet() == 2) throw new IllegalStateException("数据库断了一下");
            } catch (RuntimeException e) {
                System.out.println("记下来，下次继续：" + e.getMessage());
            }
        }, 0, 50, TimeUnit.MILLISECONDS);
        Thread.sleep(500);
        System.out.println("半秒过去，执行了不止两次：" + (guarded.get() > 2));
        // endregion guarded
        timer.shutdownNow();
    }
}
