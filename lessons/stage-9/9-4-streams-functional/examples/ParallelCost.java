import java.util.Arrays;
import java.util.function.LongSupplier;
import java.util.stream.IntStream;
import java.util.stream.LongStream;

/** 并行流什么时候快，什么时候慢。 */
public class ParallelCost {
    static volatile long sink;

    static double measure(LongSupplier work) {
        long warmUntil = System.nanoTime() + 1_000_000_000L;
        while (System.nanoTime() < warmUntil) sink = work.getAsLong();
        long[] times = new long[21];
        for (int i = 0; i < times.length; i++) {
            long start = System.nanoTime();
            sink = work.getAsLong();
            times[i] = System.nanoTime() - start;
        }
        Arrays.sort(times);
        return times[times.length / 2] / 1e3;
    }

    // region works
    /** 每个元素都要算很久。 */
    static boolean isPrime(int n) {
        for (int i = 2; (long) i * i <= n; i++) {
            if (n % i == 0) return false;
        }
        return n > 1;
    }

    static long primes(IntStream numbers) {
        return numbers.filter(n -> isPrime(n)).count();
    }
    // endregion works

    static void row(String name, LongSupplier sequential, LongSupplier parallel) {
        System.out.printf("%10.1f %10.1f   %s%n", measure(sequential), measure(parallel), name);
    }

    public static void main(String[] args) {
        System.out.println("CPU 核数：" + Runtime.getRuntime().availableProcessors());
        System.out.println("    顺序流     并行流   单位微秒");
        // region rows
        row(
                "找三十万以内的质数",
                () -> primes(IntStream.range(0, 300_000)),
                () -> primes(IntStream.range(0, 300_000).parallel()));
        row(
                "一千个数相加",
                () -> LongStream.range(0, 1000).map(n -> n * 3).sum(),
                () -> LongStream.range(0, 1000).parallel().map(n -> n * 3).sum());
        row(
                "用 iterate 逐个推出一百万个数再相加",
                () -> LongStream.iterate(1, n -> n + 3)
                        .limit(1_000_000)
                        .sum(),
                () -> LongStream.iterate(1, n -> n + 3)
                        .parallel()
                        .limit(1_000_000)
                        .sum());
        // endregion rows
    }
}
