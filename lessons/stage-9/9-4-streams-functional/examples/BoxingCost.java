import java.util.Arrays;
import java.util.List;
import java.util.function.LongSupplier;
import java.util.stream.LongStream;

/** 一百万个数求和：装箱的流、基本类型流、for 循环。 */
public class BoxingCost {
    static volatile long sink;

    static double measure(LongSupplier work) {
        for (int i = 0; i < 100; i++) sink = work.getAsLong();
        long[] times = new long[21];
        for (int i = 0; i < times.length; i++) {
            long start = System.nanoTime();
            sink = work.getAsLong();
            times[i] = System.nanoTime() - start;
        }
        Arrays.sort(times);
        return times[times.length / 2] / 1e6;
    }

    public static void main(String[] args) {
        // region boxing
        List<Long> boxed = LongStream.range(0, 1_000_000).boxed().toList();
        long[] plain = LongStream.range(0, 1_000_000).toArray();
        double reduce = measure(() -> boxed.stream().reduce(0L, Long::sum));
        double mapped =
                measure(() -> boxed.stream().mapToLong(Long::longValue).sum());
        double primitive = measure(() -> Arrays.stream(plain).sum());
        double loop =
                measure(
                        () -> {
                            long total = 0;
                            for (long value : plain) total += value;
                            return total;
                        });
        // endregion boxing
        System.out.printf("Stream<Long> 的 reduce：%.2f 毫秒%n", reduce);
        System.out.printf("Stream<Long> 先 mapToLong：%.2f 毫秒%n", mapped);
        System.out.printf("LongStream：%.2f 毫秒%n", primitive);
        System.out.printf("for 循环：%.2f 毫秒%n", loop);
    }
}
