import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.TimeUnit;

/** 关闭线程池：先不接新任务，等一段时间，还没完就中断。 */
public class Shutdown {
    static void work(String name, long ms) {
        try {
            Thread.sleep(ms);
            System.out.println("  " + name + " 做完了");
        } catch (InterruptedException e) {
            System.out.println("  " + name + " 被中断");
        }
    }

    // region stop
    static void stop(ExecutorService pool, long graceMs) throws InterruptedException {
        pool.shutdown(); // 不再接新任务，已经接下的继续
        if (pool.awaitTermination(graceMs, TimeUnit.MILLISECONDS)) {
            System.out.println("  都做完了，正常关闭");
            return;
        }
        List<Runnable> never = pool.shutdownNow(); // 中断正在做的，交出还没开始的
        System.out.println("  等不及了，还有 " + never.size() + " 个没开始");
        pool.awaitTermination(1, TimeUnit.SECONDS);
    }
    // endregion stop

    public static void main(String[] args) throws InterruptedException {
        System.out.println("① 短任务，给 500 毫秒");
        ExecutorService quick = Executors.newFixedThreadPool(1);
        quick.execute(() -> work("短任务 1", 50));
        quick.execute(() -> work("短任务 2", 50));
        stop(quick, 500);

        System.out.println("② 长任务，给 100 毫秒");
        ExecutorService slow = Executors.newFixedThreadPool(1);
        for (int i = 1; i <= 3; i++) {
            String name = "长任务 " + i;
            slow.execute(() -> work(name, 5000));
        }
        stop(slow, 100);

        System.out.println("③ 关闭之后再提交");
        try {
            slow.execute(() -> work("迟到的", 1));
        } catch (RejectedExecutionException e) {
            System.out.println("  RejectedExecutionException");
        }
    }
}
