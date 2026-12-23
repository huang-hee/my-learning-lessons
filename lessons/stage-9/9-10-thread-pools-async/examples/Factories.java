import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/** Executors 的两个工厂方法各自少了一个上限。 */
public class Factories {
    static void hold(CountDownLatch latch) {
        try {
            latch.await();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    public static void main(String[] args) {
        CountDownLatch release = new CountDownLatch(1);

        // region fixed
        ExecutorService fixed = Executors.newFixedThreadPool(2);
        for (int i = 0; i < 100_000; i++) fixed.execute(() -> hold(release));
        ThreadPoolExecutor inside = (ThreadPoolExecutor) fixed;
        System.out.println("newFixedThreadPool(2)：线程 " + inside.getPoolSize()
                + "，排队 " + inside.getQueue().size()
                + "，还能再排 " + inside.getQueue().remainingCapacity());
        // endregion fixed

        // region cached
        ThreadPoolExecutor cached = (ThreadPoolExecutor) Executors.newCachedThreadPool();
        for (int i = 0; i < 500; i++) cached.execute(() -> hold(release));
        System.out.println("newCachedThreadPool()：线程 " + cached.getPoolSize()
                + "，上限 " + cached.getMaximumPoolSize());
        // endregion cached

        // region never-max
        ThreadPoolExecutor surprising = new ThreadPoolExecutor(
                1, 8, 60, TimeUnit.SECONDS, new LinkedBlockingQueue<>());
        for (int i = 0; i < 100; i++) surprising.execute(() -> hold(release));
        System.out.println("核心 1、最大 8、无界队列：线程 " + surprising.getPoolSize());
        // endregion never-max

        release.countDown();
        fixed.shutdown();
        cached.shutdown();
        surprising.shutdown();
    }
}
