import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/** List 的两个坑：remove 的两种重载、Arrays.asList 不是普通的 ArrayList。 */
public class ListTraps {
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
        // region remove
        List<Integer> ports = new ArrayList<>(List.of(3, 2, 1, 0));
        ports.remove(1);
        System.out.println("remove(1)：" + ports);
        ports.remove(Integer.valueOf(1));
        System.out.println("remove(Integer.valueOf(1))：" + ports);
        // endregion remove

        // region as-list
        String[] names = {"search", "read"};
        List<String> list = Arrays.asList(names);
        attempt("add", () -> list.add("write"));
        attempt("set", () -> list.set(0, "grep"));
        System.out.println("原来的数组：" + Arrays.toString(names));

        int[] scores = {90, 80};
        System.out.println(
                "Arrays.asList(int[]) 的长度：" + Arrays.asList(scores).size());
        // endregion as-list
    }
}
