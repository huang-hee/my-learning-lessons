import java.util.Arrays;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ForkJoinPool;
import java.util.stream.IntStream;

/** 全部并行流共用一个线程池：一处堵住，别处的并行流就没有线程可用。 */
public class CommonPool {
    static volatile long sink;

    static boolean isPrime(int n) {
        for (int i = 2; (long) i * i <= n; i++) {
            if (n % i == 0) return false;
        }
        return n > 1;
    }

    // region work
    /** 纯计算：数一数一百万以内的质数。 */
    static long primes(boolean parallel) {
        IntStream numbers = IntStream.range(0, 1_000_000);
        if (parallel) numbers = numbers.parallel();
        return numbers.filter(n -> isPrime(n)).count();
    }
    // endregion work

    /** 先跑 1 秒热身，再量 11 遍取中位数，单位毫秒。 */
    static double measure(boolean parallel) {
        long warmUntil = System.nanoTime() + 1_000_000_000;
        while (System.nanoTime() < warmUntil) sink = primes(parallel);
        double[] times = new double[11];
        for (int i = 0; i < times.length; i++) {
            long start = System.nanoTime();
            sink = primes(parallel);
            times[i] = (System.nanoTime() - start) / 1e6;
        }
        Arrays.sort(times);
        return times[times.length / 2];
    }

    static void waitFor(CountDownLatch reply) {
        try {
            reply.await();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    public static void main(String[] args) throws Exception {
        System.out.println("公共线程池的线程数：" + ForkJoinPool.commonPool().getParallelism());
        // region blocked
        System.out.printf("顺序流：%.1f 毫秒%n", measure(false));
        System.out.printf("并行流，公共线程池空闲：%.1f 毫秒%n", measure(true));

        // 别的代码在并行流里等网络，回复一直没来。这里用一把门闩代替网络
        CountDownLatch reply = new CountDownLatch(1);
        Thread other = new Thread(() ->
                IntStream.range(0, 1000)
                        .parallel()
                        .forEach(i -> waitFor(reply)));
        other.start();
        Thread.sleep(200);
        System.out.printf("并行流，线程都被占住：%.1f 毫秒%n", measure(true));

        reply.countDown();
        other.join();
        // endregion blocked
    }
}
