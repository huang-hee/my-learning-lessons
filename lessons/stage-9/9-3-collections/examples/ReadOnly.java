import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;

/** 只读视图和不可变副本；null 的处理；不可变只管一层。 */
public class ReadOnly {
    // region attempt
    static void attempt(String what, Runnable action) {
        try {
            action.run();
            System.out.println(what + "：成功");
        } catch (RuntimeException e) {
            System.out.println(what + "：" + e.getClass().getSimpleName());
        }
    }
    // endregion attempt

    public static void main(String[] args) {
        // region view-or-copy
        List<String> source = new ArrayList<>(List.of("a", "b"));
        List<String> view = Collections.unmodifiableList(source);
        List<String> copy = List.copyOf(source);
        attempt("view.add", () -> view.add("x"));
        attempt("copy.add", () -> copy.add("x"));
        source.add("c");
        System.out.println("源加了 c 之后，view：" + view + "，copy：" + copy);
        System.out.println(
                "再 copyOf 一次还是同一个对象：" + (List.copyOf(copy) == copy));
        // endregion view-or-copy

        // region nulls
        List<String> withNull = Arrays.asList("a", null);
        attempt(
                "unmodifiableList 包含 null",
                () -> Collections.unmodifiableList(withNull));
        attempt("List.copyOf 包含 null", () -> List.copyOf(withNull));
        attempt(
                "List.of(\"a\").contains(null)",
                () -> List.of("a").contains(null));
        attempt("Map.of 重复的键", () -> Map.of("k", 1, "k", 2));
        // endregion nulls

        // region shallow
        List<List<String>> outer = List.of(new ArrayList<>(List.of("a")));
        outer.get(0).add("b");
        System.out.println("List.of 里的可变列表：" + outer);
        // endregion shallow

        // region map-order
        System.out.println("Map.of 的顺序：" + Map.of("s1", 1, "s2", 2, "s3", 3, "s4", 4).keySet());
        // endregion map-order
    }
}
