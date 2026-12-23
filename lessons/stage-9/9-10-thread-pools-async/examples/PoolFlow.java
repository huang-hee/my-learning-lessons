import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/** 用很小的参数，看任务一个个进来时线程池怎么处理。 */
public class PoolFlow {
    public static void main(String[] args) throws InterruptedException {
        CountDownLatch release = new CountDownLatch(1);
        // region pool
        ThreadPoolExecutor pool = new ThreadPoolExecutor(
                2, // 核心线程数
                4, // 最大线程数
                200, TimeUnit.MILLISECONDS, // 多出来的线程空闲多久后退出
                new ArrayBlockingQueue<>(2), // 排队的地方，最多 2 个
                Thread::new, // 怎么造线程
                new ThreadPoolExecutor.AbortPolicy()); // 实在放不下怎么办
        // endregion pool

        // region submit
        for (int i = 1; i <= 7; i++) {
            int id = i;
            try {
                pool.execute(() -> {
                    waitFor(release); // 全部任务都卡在这里，直到放行
                    System.out.println("  做完任务 " + id);
                });
                System.out.printf("任务 %d：线程 %d 个，排队 %d 个%n",
                        id, pool.getPoolSize(), pool.getQueue().size());
            } catch (RejectedExecutionException e) {
                System.out.printf("任务 %d：被拒绝%n", id);
            }
        }
        // endregion submit

        release.countDown();
        Thread.sleep(600);
        System.out.println("空闲 600 毫秒后，线程 " + pool.getPoolSize() + " 个");
        pool.shutdown();
    }

    static void waitFor(CountDownLatch latch) {
        try {
            latch.await();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
}
