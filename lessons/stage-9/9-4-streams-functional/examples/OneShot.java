import java.util.List;
import java.util.function.Supplier;
import java.util.stream.Stream;

/** 流只能消费一次；流水线里的副作用不可靠。 */
public class OneShot {
    public static void main(String[] args) {
        // region twice
        Stream<Integer> times = Stream.of(50, 300, 200);
        System.out.println("最大：" + times.max(Integer::compare).get());
        try {
            System.out.println("个数：" + times.count());
        } catch (IllegalStateException e) {
            System.out.println(e.getMessage());
        }
        // endregion twice

        // region supplier
        List<Integer> source = List.of(50, 300, 200);
        Supplier<Stream<Integer>> slow =
                () -> source.stream().filter(ms -> ms > 100);
        System.out.println("个数 " + slow.get().count());
        System.out.println("列表 " + slow.get().toList());
        // endregion supplier

        // region peek
        long count =
                List.of(1, 2, 3).stream()
                        .peek(n -> System.out.println("看到 " + n))
                        .count();
        System.out.println("count：" + count);
        // endregion peek
    }
}
