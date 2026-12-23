import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

/** 同样的线程数，对计算和对等待的效果完全不同。 */
public class PoolSize {
    // region works
    /** 纯计算：数出十五万以内的质数。 */
    static long compute() {
        long count = 0;
        for (int n = 2; n < 150_000; n++) {
            boolean prime = true;
            for (int d = 2; d * d <= n; d++) {
                if (n % d == 0) {
                    prime = false;
                    break;
                }
            }
            if (prime) count++;
        }
        return count;
    }

    /** 等待：调用别的服务，这里用 sleep 代替。 */
    static long callService() throws InterruptedException {
        Thread.sleep(50);
        return 1;
    }
    // endregion works

    interface Work {
        long run() throws Exception;
    }

    // region measure
    static long measure(int threads, int tasks, Work work) throws Exception {
        try (ExecutorService pool = Executors.newFixedThreadPool(threads)) {
            long begin = System.nanoTime();
            List<Future<Long>> results = new ArrayList<>();
            for (int i = 0; i < tasks; i++) results.add(pool.submit(work::run));
            for (Future<Long> result : results) result.get();
            return (System.nanoTime() - begin) / 1_000_000;
        }
    }
    // endregion measure

    public static void main(String[] args) throws Exception {
        System.out.println("CPU 核数：" + Runtime.getRuntime().availableProcessors());
        measure(4, 100, PoolSize::compute);
        System.out.println("线程数   200 个计算任务   200 个等 50 毫秒的任务");
        for (int threads : new int[] {1, 4, 16, 64, 200}) {
            System.out.printf("%5d %10d 毫秒 %14d 毫秒%n",
                    threads,
                    measure(threads, 200, PoolSize::compute),
                    measure(threads, 200, PoolSize::callService));
        }
    }
}
