import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/** 线程都建好并且闲着时，一口气提交的一批也先进队列，队列放不下就拒绝。 */
public class IdlePool {
    static ThreadPoolExecutor pool() {
        return new ThreadPoolExecutor(3, 3, 0, TimeUnit.SECONDS, new ArrayBlockingQueue<>(4));
    }

    // region batch
    /** 一口气提交 count 个做不完的任务，返回被拒绝了几个。 */
    static int rejected(ThreadPoolExecutor pool, int count) {
        CountDownLatch release = new CountDownLatch(1);
        int rejected = 0;
        for (int i = 0; i < count; i++) {
            try {
                pool.execute(() -> hold(release));
            } catch (RejectedExecutionException e) {
                rejected++;
            }
        }
        release.countDown();
        return rejected;
    }
    // endregion batch

    static void hold(CountDownLatch latch) {
        try {
            latch.await();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    public static void main(String[] args) throws InterruptedException {
        // region compare
        int fresh = 0;
        for (int i = 0; i < 100; i++) {
            ThreadPoolExecutor pool = pool(); // 一个线程都还没有
            if (rejected(pool, 7) > 0) fresh++;
            pool.shutdown();
        }
        System.out.println("新建的线程池，一批 7 个：100 批里 " + fresh + " 批有拒绝");

        ThreadPoolExecutor idle = pool();
        idle.prestartAllCoreThreads(); // 先把 3 个线程都建好
        for (int count : new int[] {7, 4}) {
            int batches = 0;
            for (int i = 0; i < 100; i++) {
                Thread.sleep(5); // 等上一批做完，线程都闲下来
                if (rejected(idle, count) > 0) batches++;
            }
            System.out.println("3 个线程都闲着，一批 " + count + " 个：100 批里 " + batches + " 批有拒绝");
        }
        idle.shutdown();
        // endregion compare
    }
}
