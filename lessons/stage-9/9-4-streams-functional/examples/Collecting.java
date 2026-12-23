import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.stream.Collectors;

/** collect 和常用的收集器。 */
public class Collecting {
    // region call
    record Call(String model, String user, long ms) {}

    static final List<Call> CALLS =
            List.of(
                    new Call("gpt", "ada", 300),
                    new Call("claude", "bob", 1200),
                    new Call("claude", "ada", 800),
                    new Call("gpt", "bob", 500));
    // endregion call

    static void attempt(String what, Runnable action) {
        try {
            action.run();
            System.out.println(what + "：成功");
        } catch (RuntimeException e) {
            System.out.println(what + "：" + e.getClass().getSimpleName() + "，" + e.getMessage());
        }
    }

    public static void main(String[] args) {
        // region grouping
        Map<String, List<Call>> grouped =
                CALLS.stream().collect(Collectors.groupingBy(Call::model));
        System.out.println("一个参数，claude 组：" + grouped.get("claude"));

        Map<String, Long> counts =
                CALLS.stream()
                        .collect(Collectors.groupingBy(
                                Call::model, Collectors.counting()));
        System.out.println("两个参数：" + counts);

        TreeMap<String, List<String>> users =
                CALLS.stream()
                        .collect(Collectors.groupingBy(
                                Call::model,
                                TreeMap::new,
                                Collectors.mapping(Call::user, Collectors.toList())));
        System.out.println("三个参数：" + users);
        // endregion grouping

        // region partition
        List<Call> quick =
                CALLS.stream().filter(call -> call.ms() < 600).toList();
        Map<Boolean, List<Call>> parts =
                quick.stream()
                        .collect(Collectors.partitioningBy(
                                call -> call.ms() > 1000));
        Map<Boolean, List<Call>> groups =
                quick.stream()
                        .collect(Collectors.groupingBy(call -> call.ms() > 1000));
        System.out.println("partitioningBy 里超过 1 秒的：" + parts.get(true));
        System.out.println("groupingBy 里超过 1 秒的：" + groups.get(true));
        // endregion partition

        // region to-map
        attempt(
                "两个参数",
                () -> CALLS.stream()
                        .collect(Collectors.toMap(Call::model, Call::ms)));
        Map<String, Long> slowest =
                CALLS.stream()
                        .collect(Collectors.toMap(
                                Call::model, Call::ms, Math::max));
        System.out.println("加上合并函数：" + slowest);
        // endregion to-map

        // region summary
        String names =
                CALLS.stream()
                        .map(Call::user)
                        .distinct()
                        .collect(Collectors.joining("、"));
        System.out.println("joining：" + names);
        System.out.println(
                CALLS.stream().mapToLong(Call::ms).summaryStatistics());
        String range =
                CALLS.stream()
                        .collect(Collectors.teeing(
                                Collectors.minBy(Comparator.comparing(Call::ms)),
                                Collectors.maxBy(Comparator.comparing(Call::ms)),
                                (min, max) ->
                                        min.get().ms() + "～" + max.get().ms()));
        System.out.println("teeing：" + range);
        // endregion summary

        // region lists
        List<Call> fixed = CALLS.stream().toList();
        List<Call> loose = CALLS.stream().collect(Collectors.toList());
        attempt("stream.toList() 的结果 add", () -> fixed.add(null));
        String type = loose.getClass().getSimpleName();
        System.out.println("Collectors.toList() 得到 " + type);
        // endregion lists
    }
}
