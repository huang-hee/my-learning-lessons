import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** 每个线程缓存一个 8 KB 的缓冲区：200 个线程的池和五万个虚拟线程各占多少堆。 */
public class ThreadLocalCost {
    // region cache
    static final ThreadLocal<byte[]> BUFFER =
            ThreadLocal.withInitial(() -> new byte[8192]);
    // endregion cache

    public static void main(String[] args) throws Exception {
        measure("线程池 200 个线程", Executors.newFixedThreadPool(200), 200);
        measure("虚拟线程 50000 个", Executors.newVirtualThreadPerTaskExecutor(), 50_000);
    }

    static void measure(String label, ExecutorService executor, int threads) throws Exception {
        long before = usedHeap();
        CountDownLatch filled = new CountDownLatch(threads);
        CountDownLatch release = new CountDownLatch(1);
        try (executor) {
            for (int i = 0; i < threads; i++) {
                executor.submit(() -> {
                    BUFFER.get()[0] = 1;
                    filled.countDown();
                    release.await(); // 等下游，缓冲区一直占着
                    return null;
                });
            }
            filled.await();
            System.out.println(label + "，堆多用了 " + (usedHeap() - before) / 1024 / 1024 + " MB");
            release.countDown();
        }
    }

    static long usedHeap() {
        System.gc();
        Runtime runtime = Runtime.getRuntime();
        return runtime.totalMemory() - runtime.freeMemory();
    }
}
