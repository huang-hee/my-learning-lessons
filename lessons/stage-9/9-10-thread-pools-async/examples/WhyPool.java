import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicLong;

/** 一万个很小的任务，每个任务新建一个线程，和重复使用几个线程。 */
public class WhyPool {
    static final int TASKS = 10_000;
    static final AtomicLong sum = new AtomicLong();

    // region task
    static void task(CountDownLatch done) {
        sum.incrementAndGet();
        done.countDown();
    }
    // endregion task

    public static void main(String[] args) throws InterruptedException {
        for (int round = 0; round < 2; round++) {
            // region both
            CountDownLatch first = new CountDownLatch(TASKS);
            long begin = System.nanoTime();
            for (int i = 0; i < TASKS; i++) new Thread(() -> task(first)).start();
            first.await();
            long eachOwn = System.nanoTime() - begin;

            CountDownLatch second = new CountDownLatch(TASKS);
            ExecutorService pool = Executors.newFixedThreadPool(8);
            begin = System.nanoTime();
            for (int i = 0; i < TASKS; i++) pool.execute(() -> task(second));
            second.await();
            long pooled = System.nanoTime() - begin;
            pool.shutdown();
            // endregion both
            if (round == 0) continue; // 第一遍让 JIT 编译好
            System.out.println("每个任务一个线程：" + eachOwn / 1_000_000 + " 毫秒");
            System.out.println("8 个线程的线程池：" + pooled / 1_000_000 + " 毫秒");
        }
    }
}
