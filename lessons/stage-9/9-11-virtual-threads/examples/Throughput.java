import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

/** 同一段阻塞式代码，分别交给 200 个平台线程的线程池和虚拟线程，比较吞吐和延迟。 */
public class Throughput {
    static final int REQUESTS = 2000;

    public static void main(String[] args) throws Exception {
        int cores = Runtime.getRuntime().availableProcessors();
        System.out.println("CPU 核数 " + cores + "，同时到达 " + REQUESTS + " 个请求");
        measure("等下游", "线程池 200 ",
                Executors.newFixedThreadPool(200), Throughput::waiting);
        measure("等下游", "虚拟线程   ",
                Executors.newVirtualThreadPerTaskExecutor(), Throughput::waiting);

        for (int i = 0; i < 3000; i++) computing(); // 先跑热，免得第一组吃亏
        measure("纯计算", "线程池 200 ",
                Executors.newFixedThreadPool(200), Throughput::computing);
        measure("纯计算", "线程池=核数",
                Executors.newFixedThreadPool(cores), Throughput::computing);
        measure("纯计算", "虚拟线程   ",
                Executors.newVirtualThreadPerTaskExecutor(), Throughput::computing);
    }

    // region work
    /** 等下游 100 毫秒，几乎不用 CPU。 */
    static Long waiting() throws InterruptedException {
        Thread.sleep(Duration.ofMillis(100));
        return 1L;
    }

    /** 不等任何东西，一直在算。 */
    static Long computing() {
        long primes = 0;
        for (int n = 2; n < 100_000; n++) {
            boolean prime = true;
            for (int d = 2; d * d <= n; d++) {
                if (n % d == 0) {
                    prime = false;
                    break;
                }
            }
            if (prime) primes++;
        }
        return primes;
    }
    // endregion work

    // region measure
    static void measure(
            String name, String label,
            ExecutorService executor, Callable<Long> work)
            throws Exception {
        long begin = System.nanoTime();
        List<Future<Long>> latencies = new ArrayList<>();
        try (executor) {
            for (int i = 0; i < REQUESTS; i++) {
                latencies.add(executor.submit(() -> {
                    work.call();
                    return (System.nanoTime() - begin) / 1_000_000; // 延迟
                }));
            }
        }
        long total = (System.nanoTime() - begin) / 1_000_000;
        // endregion measure
        List<Long> sorted = new ArrayList<>();
        for (Future<Long> latency : latencies) sorted.add(latency.get());
        sorted.sort(null);
        System.out.printf(
                "%s  %s  每秒 %5d 个  一半在 %4d 毫秒内  99%% 在 %4d 毫秒内%n",
                name, label, REQUESTS * 1000L / total, sorted.get(REQUESTS / 2), sorted.get(REQUESTS * 99 / 100));
    }
}
