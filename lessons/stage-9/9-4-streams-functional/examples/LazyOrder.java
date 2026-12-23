import java.util.List;
import java.util.stream.Stream;

/** 在每一步里打印，看流水线按什么顺序执行。 */
public class LazyOrder {
    // region steps
    static boolean isLong(int ms) {
        System.out.println("  filter " + ms);
        return ms > 100;
    }

    static String label(int ms) {
        System.out.println("  map " + ms);
        return ms + "ms";
    }
    // endregion steps

    public static void main(String[] args) {
        List<Integer> times = List.of(50, 300, 200, 400);

        // region no-terminal
        System.out.println("① 只搭流水线");
        Stream<String> pipeline =
                times.stream().filter(ms -> isLong(ms)).map(ms -> label(ms));
        System.out.println("② 调用 toList");
        System.out.println("结果：" + pipeline.toList());
        // endregion no-terminal

        // region short-circuit
        System.out.println("③ 只要第一个");
        String first =
                times.stream()
                        .filter(ms -> isLong(ms))
                        .map(ms -> label(ms))
                        .findFirst()
                        .get();
        System.out.println("结果：" + first);
        // endregion short-circuit

        // region sorted
        System.out.println("④ 中间排个序，再要第一个");
        String fastest =
                times.stream()
                        .filter(ms -> isLong(ms))
                        .sorted()
                        .map(ms -> label(ms))
                        .findFirst()
                        .get();
        System.out.println("结果：" + fastest);
        // endregion sorted
    }
}
