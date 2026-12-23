import java.util.ArrayList;
import java.util.List;
import java.util.stream.IntStream;

/** 并行流里往共享的 ArrayList 写，会丢元素或者抛异常。 */
public class ParallelBroken {
    public static void main(String[] args) {
        // region broken
        for (int round = 1; round <= 5; round++) {
            List<Integer> shared = new ArrayList<>();
            try {
                IntStream.range(0, 100_000)
                        .parallel()
                        .forEach(n -> shared.add(n));
                System.out.println(
                        "第 " + round + " 次：应有 100000 个，实际 "
                                + shared.size());
            } catch (ArrayIndexOutOfBoundsException e) {
                System.out.println(
                        "第 " + round + " 次：" + e.getClass().getSimpleName());
            }
        }
        // endregion broken

        // region right
        List<Integer> collected =
                IntStream.range(0, 100_000).parallel().boxed().toList();
        System.out.println(
                "toList：" + collected.size()
                        + " 个，前三个 " + collected.subList(0, 3));
        // endregion right

        // region identity
        int sequential = IntStream.rangeClosed(1, 4).reduce(10, (a, b) -> a + b);
        int parallel =
                IntStream.rangeClosed(1, 4).parallel().reduce(10, (a, b) -> a + b);
        System.out.println(
                "reduce(10, …) 顺序：" + sequential + "，并行：" + parallel);
        // endregion identity
    }
}
